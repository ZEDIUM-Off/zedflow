import {
  type AnyModel,
  type Api,
  type BaseModel,
  createProvider,
  envApiKeyAuth,
  getModelType,
  isModelType,
  type Model,
  type ModelInputModality,
  type Provider,
  type ProviderAuth,
  type ProviderHeaders,
  type ProviderStreams,
} from '@earendil-works/pi-ai';
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy';
import type { CustomModelEntry, CustomProviderConfig } from './models-config.ts';

const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const STREAM_API_FACTORIES: Readonly<Record<string, () => ProviderStreams>> = {
  'anthropic-messages': anthropicMessagesApi,
  'openai-responses': openAIResponsesApi,
  'openai-completions': openAICompletionsApi,
};

const buildProviderAuth = (providerId: string, config: CustomProviderConfig): ProviderAuth => {
  const displayName = config.name ?? providerId;
  if (config.authHeader === false) {
    return {
      apiKey: { name: displayName, resolve: async () => ({ auth: {}, source: 'keyless' }) },
    };
  }
  return { apiKey: envApiKeyAuth(displayName, []) };
};

const mergeHeaders = <TValue extends string | null>(
  first: Readonly<Record<string, TValue>> | undefined,
  second: Readonly<Record<string, TValue>> | undefined,
): Record<string, TValue> | undefined =>
  first === undefined && second === undefined ? undefined : { ...first, ...second };

const buildBaseFields = (
  providerId: string,
  config: CustomProviderConfig,
  entry: CustomModelEntry,
): Omit<BaseModel<string>, 'api'> => {
  const headers = mergeHeaders(config.headers, entry.headers);
  const input: ModelInputModality[] = entry.input !== undefined ? [...entry.input] : ['text'];
  const cost = entry.cost !== undefined ? { ...entry.cost } : { ...ZERO_COST };
  return {
    id: entry.id,
    name: entry.name ?? entry.id,
    provider: providerId,
    baseUrl: entry.baseUrl ?? config.baseUrl ?? '',
    input,
    cost,
    ...(headers !== undefined ? { headers } : {}),
  };
};

const buildChatModel = (
  base: Omit<BaseModel<string>, 'api'>,
  api: Api | undefined,
  entry: CustomModelEntry,
): Model<Api> => ({
  ...base,
  api: api ?? 'openai-completions',
  reasoning: entry.reasoning ?? false,
  contextWindow: entry.contextWindow ?? 128_000,
  maxTokens: entry.maxTokens ?? 4_096,
});

const materializeModel = (
  providerId: string,
  config: CustomProviderConfig,
  entry: CustomModelEntry,
): AnyModel => {
  const base = buildBaseFields(providerId, config, entry);
  const api = entry.api ?? config.api;
  if (entry.type === 'image') {
    return {
      ...base,
      type: 'image',
      api: api ?? 'openrouter-images',
      output: entry.output !== undefined ? [...entry.output] : ['image'],
    };
  }
  if (entry.type === 'classifier') {
    return {
      ...base,
      type: 'classifier',
      api: api ?? 'openai-decisions',
      contextWindow: entry.contextWindow ?? 16_384,
    };
  }
  return buildChatModel(base, api, entry);
};

const mergeCatalog = (
  existing: readonly AnyModel[],
  providerId: string,
  config: CustomProviderConfig,
): readonly AnyModel[] => {
  const byKey = new Map<string, AnyModel>();
  for (const model of existing) {
    const headers = mergeHeaders(model.headers, config.headers);
    const updated: AnyModel = {
      ...model,
      baseUrl: config.baseUrl ?? model.baseUrl,
      ...(headers !== undefined ? { headers } : {}),
    };
    byKey.set(`${getModelType(updated)}:${updated.id}`, updated);
  }
  for (const entry of config.models ?? []) {
    const model = materializeModel(providerId, config, entry);
    byKey.set(`${getModelType(model)}:${model.id}`, model);
  }
  return [...byKey.values()];
};

export const buildCustomProvider = (providerId: string, config: CustomProviderConfig): Provider => {
  const models = (config.models ?? []).map((entry) => materializeModel(providerId, config, entry));
  const headers: ProviderHeaders | undefined =
    config.headers !== undefined ? { ...config.headers } : undefined;
  const apiFactory =
    (config.api !== undefined ? STREAM_API_FACTORIES[config.api] : undefined) ??
    openAICompletionsApi;
  return createProvider({
    id: providerId,
    name: config.name ?? providerId,
    ...(config.baseUrl !== undefined ? { baseUrl: config.baseUrl } : {}),
    ...(headers !== undefined ? { headers } : {}),
    auth: buildProviderAuth(providerId, config),
    models,
    api: apiFactory(),
  });
};

export const mergeProviderConfig = (existing: Provider, config: CustomProviderConfig): Provider => {
  const current = existing.getAllModels?.() ?? existing.getModels();
  const merged = mergeCatalog(current, existing.id, config);
  const chatModels: readonly Model<Api>[] = merged.filter((item): item is Model<Api> =>
    isModelType(item, 'chat'),
  );
  const baseUrl = config.baseUrl ?? existing.baseUrl;
  const headers = mergeHeaders<string | null>(existing.headers, config.headers);
  return {
    ...existing,
    name: config.name ?? existing.name,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(headers !== undefined ? { headers } : {}),
    getModels: () => chatModels,
    getAllModels: () => merged,
  };
};
