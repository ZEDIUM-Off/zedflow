import { mergeRecords, parseWithSchema } from '@zf/config';
import type { ModelCatalog } from '@zf/ai';
import { agentConfigSchema, type AgentMachine } from '@zf/machines/agent';
import { StateMachine, type AnyActorLogic } from 'xstate';
import { z, type ZodType } from 'zod';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import { isRecord } from '../loader/ts-loader.ts';

export interface MachineConfigContract {
  readonly schema: ZodType;
  readonly defaults: Readonly<Record<string, unknown>>;
}

export const HARNESS_KEYS = new Set(['durable', 'auth', 'authProfile']);

export const filterMachineConfig = (
  config: Readonly<Record<string, unknown>>,
  schema?: ZodType,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(config).filter(
      ([key]) =>
        !HARNESS_KEYS.has(key) &&
        (!(schema instanceof z.ZodObject) || Object.hasOwn(schema.shape, key)),
    ),
  );

const withSchemaDefaults = (contract: MachineConfigContract): MachineConfigContract => {
  const parsed = contract.schema.safeParse({});
  const defaults = parsed.success && isRecord(parsed.data) ? parsed.data : {};
  return { ...contract, defaults: mergeRecords(defaults, contract.defaults) };
};

export const readMachineConfigContract = (
  entry: DiscoveredMachine | undefined,
): MachineConfigContract | undefined => {
  if (entry === undefined) {
    return undefined;
  }
  const contract: unknown = entry.machinePackage?.config;
  if (isRecord(contract) && contract['schema'] instanceof z.ZodType) {
    return withSchemaDefaults({
      schema: contract['schema'],
      defaults: isRecord(contract['defaults']) ? contract['defaults'] : {},
    });
  }
  return readLogicConfigContract(entry.logic);
};

const readLogicConfigContract = (
  logic: AnyActorLogic | undefined,
): MachineConfigContract | undefined => {
  if (isRecord(logic) && logic['configSchema'] instanceof z.ZodType) {
    return withSchemaDefaults({ schema: logic['configSchema'], defaults: {} });
  }
  if (isRecord(logic) && isRecord(logic['agentConfig'])) {
    return { schema: agentConfigSchema, defaults: logic['agentConfig'] };
  }
  return undefined;
};

export const parseMachineConfig = (
  entry: DiscoveredMachine,
  config: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const contract = readMachineConfigContract(entry);
  if (contract === undefined) {
    return config;
  }
  const fields = filterMachineConfig(config, contract.schema);
  const parsed = parseWithSchema(contract.schema, fields, {
    file: entry.source,
    scope: entry.scope,
  });
  if (!isRecord(parsed)) {
    throw new Error(`Machine "${entry.id}" config schema must return an object`);
  }
  return parsed;
};

export const instantiateMachine = (
  entry: DiscoveredMachine,
  config: Readonly<Record<string, unknown>>,
): AnyActorLogic => {
  const logic = entry.machinePackage?.createLogic(parseMachineConfig(entry, config)) ?? entry.logic;
  if (logic === undefined) {
    throw new Error(`Machine "${entry.id}" has no logic`);
  }
  return logic;
};

/** Bind only the agent's runtime host catalog; never serialize it as configuration. */
export const bindMachineCatalog = (
  logic: AnyActorLogic,
  catalog: ModelCatalog | undefined,
): AnyActorLogic => {
  if (!catalog) {
    return logic;
  }
  if (isAgentMachine(logic)) {
    return logic.configure({ catalog });
  }
  return logic instanceof StateMachine
    ? logic.provide({
        actors: Object.fromEntries(
          Object.entries(logic.sources.actors).map(([name, child]) => [
            name,
            bindMachineCatalog(child, catalog),
          ]),
        ),
      })
    : logic;
};

const isAgentMachine = (logic: AnyActorLogic): logic is AgentMachine =>
  isRecord(logic) &&
  logic['id'] === 'agent' &&
  isRecord(logic['agentConfig']) &&
  typeof logic['configure'] === 'function';
