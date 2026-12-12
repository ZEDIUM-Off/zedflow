import type { ModelCatalogConfig } from '@zf/config';
import { getModelType, type ModelType } from '@earendil-works/pi-ai';
import type { ModelReference, ModelRegistry } from './registry.ts';

/** Credential-free model metadata suitable for menus and portable descriptions. */
export interface CatalogModel {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly type: ModelType;
  readonly enabled: boolean;
}

/** Credential-free provider identity. Authentication and endpoints remain host-only. */
export interface CatalogProvider {
  readonly id: string;
  readonly name: string;
  /** Whether the host currently offers at least one enabled model for this provider. */
  readonly enabled: boolean;
}

/** Injectable host-owned availability boundary. Resolving must reject unknown or disabled entries. */
export interface ModelCatalog {
  readonly list: () => readonly CatalogModel[];
  readonly listProviders: () => readonly CatalogProvider[];
  readonly resolve: (ref: ModelReference) => CatalogModel;
}

/** Normalize identity only; model IDs may themselves contain slashes. */
export const modelReferenceKey = (ref: ModelReference): string => {
  const key = typeof ref === 'string' ? ref.trim() : `${ref.provider.trim()}/${ref.id.trim()}`;
  if (!/^[^/\s]+\/\S.*$/.test(key)) {
    throw new Error('Invalid model reference; expected provider/modelId');
  }
  return key;
};

/** Test allowlists without accessing credentials, providers, or ambient process state. */
export const isModelEnabled = (ref: ModelReference, config?: ModelCatalogConfig): boolean => {
  if (config === undefined) {
    return true;
  }
  const key = modelReferenceKey(ref);
  const provider = key.slice(0, key.indexOf('/'));
  return (
    (config.providers === undefined || config.providers.includes(provider)) &&
    (config.models === undefined || config.models.includes(key)) &&
    !config.disabled?.includes(key)
  );
};

/** A public projection of the existing registry; never resolves credentials or discovers host providers. */
export class RegistryModelCatalog implements ModelCatalog {
  readonly #registry: ModelRegistry;
  readonly #config: ModelCatalogConfig;

  public constructor(registry: ModelRegistry, config: ModelCatalogConfig = {}) {
    this.#registry = registry;
    this.#config = structuredClone(config);
  }

  public list(): readonly CatalogModel[] {
    return this.#registry.list().map((model) => ({
      provider: model.provider,
      id: model.id,
      name: model.name,
      type: getModelType(model),
      enabled:
        this.#registry.isModelAllowed({ provider: model.provider, id: model.id }) &&
        isModelEnabled({ provider: model.provider, id: model.id }, this.#config),
    }));
  }

  public listProviders(): readonly CatalogProvider[] {
    const models = this.list();
    return this.#registry.listProviders().map((provider) => ({
      id: provider.id,
      name: provider.name,
      enabled: models.some((model) => model.provider === provider.id && model.enabled),
    }));
  }

  public resolve(ref: ModelReference): CatalogModel {
    const key = modelReferenceKey(ref);
    const found = this.list().find((model) => `${model.provider}/${model.id}` === key);
    if (!found || !found.enabled) {
      throw new Error('Model is unknown or disabled by the host catalog');
    }
    return found;
  }
}

const enabledModelKeys = (catalog: ModelCatalog): ReadonlySet<string> =>
  new Set(
    catalog
      .list()
      .filter((model) => model.enabled)
      .map(modelReferenceKey),
  );

/** Intersect host catalogs when rebinding a definition; neither host may widen the other's policy. */
export const intersectModelCatalogs = (first: ModelCatalog, second: ModelCatalog): ModelCatalog => {
  const list = (): readonly CatalogModel[] => {
    const allowed = enabledModelKeys(first);
    return second.list().map((model) => ({
      ...model,
      enabled: model.enabled && allowed.has(modelReferenceKey(model)),
    }));
  };
  return {
    list,
    listProviders: () =>
      second.listProviders().map((provider) => ({
        ...provider,
        enabled:
          provider.enabled &&
          list().some((model) => model.provider === provider.id && model.enabled),
      })),
    resolve: (ref) => {
      const permitted = first.resolve(ref);
      const selected = second.resolve(ref);
      if (!permitted.enabled || !selected.enabled) {
        throw new Error('Model is unknown or disabled by the host catalog');
      }
      return selected;
    },
  };
};
