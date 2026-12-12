import type { ZedflowTool } from '@zf/tools';
import { StateMachine, type AnyActorLogic } from 'xstate';
import { bindKitActors, type KitActors } from '@zf/kit';
import type { ZodType } from 'zod';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import { instantiateMachine, readMachineConfigContract } from './machine-config.ts';
import { collectMachineTools, selectMachineTools } from './machine-tools.ts';

export const bindRuntimeActors = (logic: AnyActorLogic, actors: KitActors): AnyActorLogic =>
  logic instanceof StateMachine ? bindKitActors(logic, actors) : logic;

export interface RuntimeMachine {
  readonly logic: AnyActorLogic;
  readonly configSchema?: ZodType;
  readonly tools: readonly ZedflowTool[];
}

export const prepareRuntimeMachine = (
  entry: DiscoveredMachine,
  config: Readonly<Record<string, unknown>>,
  toolNames: string | undefined,
): RuntimeMachine => {
  const logic = instantiateMachine(entry, config);
  const declared = [...(entry.machinePackage?.tools ?? []), ...collectMachineTools(logic)];
  const configSchema = readMachineConfigContract(entry)?.schema;
  return {
    logic,
    tools: selectMachineTools(declared, toolNames),
    ...(configSchema !== undefined ? { configSchema } : {}),
  };
};
