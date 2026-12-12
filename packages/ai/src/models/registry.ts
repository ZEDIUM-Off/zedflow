import {
  type AnyModel,
  type AuthContext,
  createModels,
  type CreateModelsOptions,
  type CredentialStore,
  getModelType,
  isModelType,
  type ModelsStore,
  type ModelType,
  type MutableModels,
  type Provider,
} from '@earendil-works/pi-ai';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import {
  JsonConfigLoader,
  type ModelRef,
  type ScopePaths,
  type ModelCatalogConfig,
} from '@zf/config';
import { isModelEnabled } from './catalog.ts';
import { type ModelCapability, supportsCapability } from './capabilities.ts';
import { buildCustomProvider, mergeProviderConfig } from './custom-provider.ts';
import { type ModelsFileConfig, parseModelsConfig } from './models-config.ts';

export type ModelReference = string | ModelRef;

export interface ModelListFilter {
  readonly provider?: string;
  readonly capability?: ModelCapability;
  readonly type?: ModelType;
  readonly reasoning?: boolean;
}

export interface ModelRegistryOptions {
  /** Optional host restriction, enforced at resolution before any provider effect. */
  readonly modelCatalog?: ModelCatalogConfig;
  readonly credentials?: CredentialStore;
  readonly modelsStore?: ModelsStore;
  readonly authContext?: AuthContext;
  readonly includeBuiltins?: boolean;
  readonly globalConfig?: ModelsFileConfig;
  readonly projectConfig?: ModelsFileConfig;
  readonly providers?: readonly Provider[];
}

const parseStringRef = (ref: string): ModelRef => {
  const slash = ref.indexOf('/');
  const provider = slash > 0 ? ref.slice(0, slash).trim() : '';
  const id = slash > 0 ? ref.slice(slash + 1).trim() : '';
  if (provider.length === 0 || id.length === 0) {
    throw new Error(`Invalid model reference "${ref}"; expected "provider/modelId"`);
  }
  return { provider, id };
};

const parseModelRef = (ref: ModelReference | undefined | null): ModelRef => {
  if (ref === undefined || ref === null) {
    throw new Error('Model reference is required; ModelRegistry never selects a default model');
  }
  if (typeof ref === 'string') {
    return parseStringRef(ref);
  }
  const provider = ref.provider.trim();
  const id = ref.id.trim();
  if (provider.length === 0 || id.length === 0) {
    throw new Error('Invalid model reference; both "provider" and "id" must be non-empty');
  }
  return { provider, id };
};

const matchesFilter = (model: AnyModel, filter: ModelListFilter): boolean => {
  if (filter.capability !== undefined && !supportsCapability(model, filter.capability)) {
    return false;
  }
  if (filter.type !== undefined && getModelType(model) !== filter.type) {
    return false;
  }
  if (filter.reasoning !== undefined) {
    return isModelType(model, 'chat') && model.reasoning === filter.reasoning;
  }
  return true;
};

const bootstrapModels = (options: ModelRegistryOptions): MutableModels => {
  const createOptions: CreateModelsOptions = {
    ...(options.credentials !== undefined ? { credentials: options.credentials } : {}),
    ...(options.modelsStore !== undefined ? { modelsStore: options.modelsStore } : {}),
    ...(options.authContext !== undefined ? { authContext: options.authContext } : {}),
  };
  return options.includeBuiltins === false
    ? createModels(createOptions)
    : builtinModels(createOptions);
};

export class ModelRegistry {
  readonly #models: MutableModels;
  readonly #loader = new JsonConfigLoader();
  readonly #catalog: ModelCatalogConfig | undefined;

  public constructor(options: ModelRegistryOptions = {}) {
    this.#catalog = options.modelCatalog ? structuredClone(options.modelCatalog) : undefined;
    this.#models = bootstrapModels(options);
    for (const provider of options.providers ?? []) {
      this.#models.setProvider(provider);
    }
    if (options.globalConfig !== undefined) {
      this.applyConfig(options.globalConfig);
    }
    if (options.projectConfig !== undefined) {
      this.applyConfig(options.projectConfig);
    }
  }

  public get piModels(): MutableModels {
    return this.#models;
  }

  public registerProvider(provider: Provider): void {
    this.#models.setProvider(provider);
  }

  public getProvider(id: string): Provider | undefined {
    return this.#models.getProvider(id);
  }

  public listProviders(): readonly Provider[] {
    return this.#models.getProviders();
  }

  public applyConfig(config: ModelsFileConfig): void {
    for (const [providerId, providerConfig] of Object.entries(config.providers)) {
      const existing = this.#models.getProvider(providerId);
      const next =
        existing !== undefined
          ? mergeProviderConfig(existing, providerConfig)
          : buildCustomProvider(providerId, providerConfig);
      this.#models.setProvider(next);
    }
  }

  public async loadFromPaths(paths: ScopePaths): Promise<void> {
    const scopes = ['global', 'project'] as const;
    for (const scope of scopes) {
      const file = paths.modelsFile(scope);
      const raw = await this.#loader.readOptionalJson(file, scope);
      if (raw !== undefined) {
        this.applyConfig(parseModelsConfig(raw, { file, scope }));
      }
    }
  }

  public list(filter: ModelListFilter = {}): readonly AnyModel[] {
    const models = this.#models.getAllModels(filter.provider);
    return models.filter((model) => matchesFilter(model, filter));
  }

  /** Test the registry's host restrictions only; availability still requires resolve(). */
  public isModelAllowed(ref: ModelReference): boolean {
    return isModelEnabled(ref, this.#catalog);
  }

  public resolve(ref: ModelReference | undefined | null): AnyModel {
    const { provider, id } = parseModelRef(ref);
    if (!this.isModelAllowed({ provider, id })) {
      throw new Error('Model is disabled by the host catalog');
    }
    if (this.#models.getProvider(provider) === undefined) {
      throw new Error(`Unknown model provider "${provider}" while resolving "${provider}/${id}"`);
    }
    const found = this.#models.getAllModels(provider).find((model) => model.id === id);
    if (found === undefined) {
      throw new Error(`Unknown model "${id}" for provider "${provider}"`);
    }
    return found;
  }
}
