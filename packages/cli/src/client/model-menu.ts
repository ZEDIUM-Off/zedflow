import {
  isModelEnabled,
  modelReferenceKey,
  type CatalogModel,
  type ModelAvailability,
  type ModelCatalog,
  type ModelReference,
} from '@zf/ai';
import type { ClientDefinition, Page, PublicEvent, RunQuery } from '@zf/client';
import { modelCatalogSchema } from '@zf/config';
import type { AgentMachine } from '@zf/machines/agent';
import type { AnyActorLogic } from 'xstate';
import { z } from 'zod';
import { isAgentMachine } from '../commands/machine-model-catalog.ts';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import type { HostClientDefinition } from '../host/options.ts';
import { pageItems } from '../host/validation.ts';

export interface PublicModelItem {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
}

const selection = z.object({
  context: z.object({
    modelCatalog: modelCatalogSchema.optional(),
    modelSelection: z.string().optional(),
    model: z.union([z.string(), z.object({ provider: z.string(), id: z.string() })]),
  }),
});

const safeKey = (ref: ModelReference): string | undefined => {
  try {
    return modelReferenceKey(ref);
  } catch {
    return undefined;
  }
};

const parseSetModelKey = (event: PublicEvent): string | undefined =>
  event.type === 'SET_MODEL' && typeof event['model'] === 'string'
    ? safeKey(event['model'])
    : undefined;

/** Single source of truth for agent model queries and SET_MODEL admission on the host. */
class AgentModelMenu {
  readonly #catalog: ModelCatalog;
  readonly #logic: AgentMachine;
  readonly #availability: ModelAvailability | undefined;

  public constructor(catalog: ModelCatalog, logic: AgentMachine, availability?: ModelAvailability) {
    this.#catalog = catalog;
    this.#logic = logic;
    this.#availability = availability;
  }

  public async query(snapshot: unknown, query: RunQuery): Promise<Page<PublicModelItem>> {
    z.strictObject({}).optional().parse(query.args);
    const allowed = this.#allowed(snapshot);
    const available = await this.#intersectAvailability(allowed);
    return pageItems(
      available.map(({ provider, id, name }) => ({ provider, id, name })),
      query,
    );
  }

  public async allowSetModel(snapshot: unknown, event: PublicEvent): Promise<boolean> {
    const availability = this.#availability;
    if (!availability) {
      return false;
    }
    const key = parseSetModelKey(event);
    if (key === undefined) {
      return false;
    }
    const entry = this.#allowed(snapshot).find((model) => modelReferenceKey(model) === key);
    if (entry === undefined) {
      return false;
    }
    return availability.isAvailable(entry);
  }

  #allowed(snapshot: unknown): readonly CatalogModel[] {
    const { context } = selection.parse(snapshot);
    const fixed =
      this.#logic.agentConfig.modelSelection === 'fixed' || context.modelSelection === 'fixed';
    const fixedKey = fixed ? safeKey(context.model) : undefined;
    if (fixed && fixedKey === undefined) {
      return [];
    }
    return this.#catalog
      .list()
      .filter(
        (model) =>
          model.type === 'chat' &&
          model.enabled &&
          isModelEnabled(model, context.modelCatalog) &&
          isModelEnabled(model, this.#logic.agentConfig.modelCatalog) &&
          (fixedKey === undefined || modelReferenceKey(model) === fixedKey),
      );
  }

  async #intersectAvailability(allowed: readonly CatalogModel[]): Promise<readonly CatalogModel[]> {
    const availability = this.#availability;
    if (!availability || allowed.length === 0) {
      return [];
    }
    const providers = [...new Set(allowed.map((model) => model.provider))];
    const groups = await Promise.all(
      providers.map((provider) => availability.listAvailable({ provider })),
    );
    const keys = new Set(groups.flat().map(modelReferenceKey));
    return allowed.filter((model) => keys.has(modelReferenceKey(model)));
  }
}

const bindMenu = (definition: ClientDefinition, menu: AgentModelMenu): HostClientDefinition => {
  const queries = [...new Set([...definition.contract.queries, 'models'])];
  return {
    ...definition,
    contract: { ...definition.contract, queries },
    query: (snapshot, query) => {
      if (query.name === 'models') {
        return menu.query(snapshot, query);
      }
      if (!definition.query) {
        throw new Error('Unknown agent query');
      }
      return definition.query(snapshot, query);
    },
    eventGuards: {
      SET_MODEL: (snapshot, event) => menu.allowSetModel(snapshot, event),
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
  availability?: ModelAvailability,
): HostClientDefinition | undefined => {
  const definition = entry.machinePackage?.client ?? attached(logic);
  if (!definition || definition.contract.id !== 'agent' || definition.contract.version !== 1) {
    return definition;
  }
  return isAgentMachine(logic) && logic.modelCatalog
    ? bindMenu(definition, new AgentModelMenu(logic.modelCatalog, logic, availability))
    : definition;
};
