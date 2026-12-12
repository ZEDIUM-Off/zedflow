import { isModelEnabled, modelReferenceKey, type ModelCatalog } from '@zf/ai';
import type { ClientDefinition, Page, RunQuery } from '@zf/client';
import { modelCatalogSchema } from '@zf/config';
import type { AgentMachine } from '@zf/machines/agent';
import { z } from 'zod';
import { pageItems } from '../host/validation.ts';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import { isAgentMachine } from '../commands/machine-model-catalog.ts';
import type { AnyActorLogic } from 'xstate';

const selection = z.object({
  context: z.object({
    modelCatalog: modelCatalogSchema.optional(),
    modelSelection: z.string().optional(),
    model: z.union([z.string(), z.object({ provider: z.string(), id: z.string() })]),
  }),
});
const menu = (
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
  logic: AgentMachine,
  definition: ClientDefinition,
  catalog: ModelCatalog,
): ClientDefinition => {
  const queries = [...new Set([...definition.contract.queries, 'models'])];
  return {
    ...definition,
    contract: { ...definition.contract, queries },
    query: (snapshot, query) => {
      if (query.name === 'models') {
        return menu(catalog, logic, snapshot, query);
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

export const runtimeClient = (
  entry: DiscoveredMachine,
  logic: AnyActorLogic,
): ClientDefinition | undefined => {
  const definition = entry.machinePackage?.client ?? attached(logic);
  if (!definition || definition.contract.id !== 'agent' || definition.contract.version !== 1) {
    return definition;
  }
  return isAgentMachine(logic) && logic.modelCatalog
    ? bindMenu(logic, definition, logic.modelCatalog)
    : definition;
};
