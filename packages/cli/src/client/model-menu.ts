import { isModelEnabled, modelReferenceKey, type ModelCatalog, type ModelRegistry } from '@zf/ai';
import type { ClientDefinition, Page, RunQuery } from '@zf/client';
import { modelCatalogSchema } from '@zf/config';
import type { AgentMachine } from '@zf/machines/agent';
import { z } from 'zod';
import { pageItems } from '../host/validation.ts';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import { isAgentMachine } from '../commands/machine-model-catalog.ts';
import type { AnyActorLogic } from 'xstate';
import { createHostModelChoices, type HostModelChoices } from './host-model-choices.ts';

export type { HostModelChoices };

export interface RuntimeClientBinding {
  readonly client: ClientDefinition;
  readonly modelChoices?: HostModelChoices;
}

const selection = z.object({
  context: z.object({
    modelCatalog: modelCatalogSchema.optional(),
    modelSelection: z.string().optional(),
    model: z.union([z.string(), z.object({ provider: z.string(), id: z.string() })]),
  }),
});

const catalogMenu = (
  catalog: ModelCatalog,
  logic: AgentMachine,
  snapshot: unknown,
  query: RunQuery,
): Page<unknown> => {
  z.strictObject({}).optional().parse(query.args);
  const { context } = selection.parse(snapshot);
  const fixed = logic.agentConfig.modelSelection === 'fixed' || context.modelSelection === 'fixed';
  const items = catalog
    .list()
    .filter((m) => m.type === 'chat')
    .filter(
      (m) =>
        m.enabled &&
        isModelEnabled(m, context.modelCatalog) &&
        isModelEnabled(m, logic.agentConfig.modelCatalog),
    )
    .filter((m) => !fixed || modelReferenceKey(m) === modelReferenceKey(context.model))
    .map(({ provider, id, name }) => ({ provider, id, name }));
  return pageItems(items, query);
};

const bindMenu = (
  definition: ClientDefinition,
  modelsQuery: (snapshot: unknown, query: RunQuery) => Page<unknown>,
): ClientDefinition => {
  const queries = [...new Set([...definition.contract.queries, 'models'])];
  return {
    ...definition,
    contract: { ...definition.contract, queries },
    query: (snapshot, query) => {
      if (query.name === 'models') {
        return modelsQuery(snapshot, query);
      }
      if (!definition.query) {
        throw new Error('Unknown agent query');
      }
      return definition.query(snapshot, query);
    },
  };
};

const attached = (logic: AnyActorLogic): ClientDefinition | undefined => {
  if (!('client' in logic)) {
    return undefined;
  }
  const client = logic.client;
  if (
    !client ||
    typeof client !== 'object' ||
    !('contract' in client) ||
    !('project' in client) ||
    !('parseEvent' in client)
  ) {
    return undefined;
  }
  return client as ClientDefinition;
};

const bindHostMenu = (
  definition: ClientDefinition,
  logic: AgentMachine,
  hostRegistry: ModelRegistry,
): RuntimeClientBinding => ({
  client: bindMenu(definition, () => {
    throw new Error('Host model choices require a project host');
  }),
  modelChoices: createHostModelChoices(hostRegistry, logic),
});

const isAgentContract = (
  definition: ClientDefinition,
  logic: AnyActorLogic,
): logic is AgentMachine =>
  definition.contract.id === 'agent' && definition.contract.version === 1 && isAgentMachine(logic);

export const runtimeClient = (
  entry: DiscoveredMachine,
  logic: AnyActorLogic,
  hostRegistry?: ModelRegistry,
): RuntimeClientBinding | undefined => {
  const definition = entry.machinePackage?.client ?? attached(logic);
  if (!definition) {
    return undefined;
  }
  if (!isAgentContract(definition, logic)) {
    return { client: definition };
  }
  if (hostRegistry !== undefined) {
    return bindHostMenu(definition, logic, hostRegistry);
  }
  const explicit = logic.modelCatalog;
  return explicit
    ? { client: bindMenu(definition, (s, q) => catalogMenu(explicit, logic, s, q)) }
    : { client: definition };
};
