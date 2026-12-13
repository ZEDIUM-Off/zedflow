import {
  isModelEnabled,
  isModelType,
  modelReferenceKey,
  type Api,
  type Model,
  type ModelRegistry,
} from '@zf/ai';
import type { Page, PublicEvent, RunQuery } from '@zf/client';
import { modelCatalogSchema } from '@zf/config';
import type { AgentMachine } from '@zf/machines/agent';
import { z } from 'zod';
import { pageItems } from '../host/validation.ts';

export interface PublicModelItem {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
}

export interface HostModelChoices {
  readonly query: (snapshot: unknown, query: RunQuery) => Promise<Page<PublicModelItem>>;
  readonly accepts: (snapshot: unknown, event: PublicEvent) => Promise<boolean>;
}

const selectionSchema = z.object({
  context: z.object({
    modelCatalog: modelCatalogSchema.optional(),
    modelSelection: z.string().optional(),
    model: z.union([z.string(), z.object({ provider: z.string(), id: z.string() })]),
  }),
});

type SelectionContext = z.infer<typeof selectionSchema>['context'];

interface ChoicePolicy {
  readonly registry: ModelRegistry;
  readonly logic: AgentMachine;
  readonly context: SelectionContext;
  readonly fixed: boolean;
}

const parsePolicy = (
  registry: ModelRegistry,
  logic: AgentMachine,
  snapshot: unknown,
): ChoicePolicy => {
  const { context } = selectionSchema.parse(snapshot);
  const fixed = logic.agentConfig.modelSelection === 'fixed' || context.modelSelection === 'fixed';
  return { registry, logic, context, fixed };
};

const isAllowedChoice = (
  model: { readonly provider: string; readonly id: string },
  policy: ChoicePolicy,
): boolean =>
  policy.registry.isModelAllowed(model) &&
  isModelEnabled(model, policy.context.modelCatalog) &&
  isModelEnabled(model, policy.logic.agentConfig.modelCatalog) &&
  (!policy.fixed || modelReferenceKey(model) === modelReferenceKey(policy.context.model));

const availableForProvider = async (
  registry: ModelRegistry,
  providerId: string,
): Promise<readonly Model<Api>[]> => {
  try {
    return await registry.piModels.getAvailable(providerId);
  } catch {
    return [];
  }
};

const availableHostChatModels = async (registry: ModelRegistry): Promise<readonly Model<Api>[]> => {
  const groups = await Promise.all(
    registry.listProviders().map((provider) => availableForProvider(registry, provider.id)),
  );
  return groups.flat().filter((model) => isModelType(model, 'chat'));
};

const filterHostChoices = (
  models: readonly Model<Api>[],
  registry: ModelRegistry,
  logic: AgentMachine,
  snapshot: unknown,
): readonly PublicModelItem[] => {
  const policy = parsePolicy(registry, logic, snapshot);
  return models
    .filter((model) => isModelType(model, 'chat') && isAllowedChoice(model, policy))
    .map(({ provider, id, name }) => ({ provider, id, name }));
};

const parseModelKey = (event: PublicEvent): string | undefined => {
  const model = event['model'];
  if (event.type !== 'SET_MODEL' || typeof model !== 'string') {
    return undefined;
  }
  try {
    return modelReferenceKey(model);
  } catch {
    return undefined;
  }
};

export const createHostModelChoices = (
  registry: ModelRegistry,
  logic: AgentMachine,
): HostModelChoices => ({
  query: async (snapshot, query) => {
    z.strictObject({}).optional().parse(query.args);
    const models = await availableHostChatModels(registry);
    return pageItems(filterHostChoices(models, registry, logic, snapshot), query);
  },
  accepts: async (snapshot, event) => {
    if (event.type !== 'SET_MODEL') {
      return true;
    }
    const key = parseModelKey(event);
    if (key === undefined) {
      return false;
    }
    const slash = key.indexOf('/');
    const ref = { provider: key.slice(0, slash), id: key.slice(slash + 1) };
    if (!isAllowedChoice(ref, parsePolicy(registry, logic, snapshot))) {
      return false;
    }
    const models = await availableForProvider(registry, ref.provider);
    return models.some((model) => isModelType(model, 'chat') && modelReferenceKey(model) === key);
  },
});
