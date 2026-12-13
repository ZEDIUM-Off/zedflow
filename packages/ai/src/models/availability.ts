import {
  isModelType,
  type Api,
  type AuthOperationOptions,
  type Model,
} from '@earendil-works/pi-ai';
import { modelReferenceKey } from './catalog.ts';
import type { ModelReference, ModelRegistry } from './registry.ts';

/** Credential-free projection of a chat model currently available on the host. */
export interface AvailableModel {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly type: 'chat';
}

export interface ModelAvailabilityOptions extends AuthOperationOptions {
  readonly provider?: string;
}

/** Lazy host-owned authentication availability boundary. Never exposes credentials or endpoints. */
export interface ModelAvailability {
  readonly listAvailable: (
    options?: ModelAvailabilityOptions,
  ) => Promise<readonly AvailableModel[]>;
  readonly isAvailable: (ref: ModelReference, options?: AuthOperationOptions) => Promise<boolean>;
}

const toAvailableModel = (model: Model<Api>): AvailableModel => ({
  provider: model.provider,
  id: model.id,
  name: model.name,
  type: 'chat',
});

const normalizeKey = (ref: ModelReference): string | undefined => {
  try {
    return modelReferenceKey(ref);
  } catch {
    return undefined;
  }
};

const availableForProvider = async (
  registry: ModelRegistry,
  providerId: string,
  options?: AuthOperationOptions,
): Promise<readonly Model<Api>[]> => {
  try {
    const models = await registry.piModels.getAvailable(providerId, options);
    return models.filter((model) => isModelType(model, 'chat'));
  } catch (error) {
    if (options?.signal?.aborted) {
      throw error;
    }
    return [];
  }
};

/** Lazy Pi-backed chat availability with per-provider fault isolation and no secret leakage. */
export class RegistryModelAvailability implements ModelAvailability {
  readonly #registry: ModelRegistry;

  public constructor(registry: ModelRegistry) {
    this.#registry = registry;
  }

  public async listAvailable(
    options?: ModelAvailabilityOptions,
  ): Promise<readonly AvailableModel[]> {
    options?.signal?.throwIfAborted();
    const authOptions = options?.signal ? { signal: options.signal } : undefined;
    if (options?.provider !== undefined) {
      const models = await availableForProvider(this.#registry, options.provider, authOptions);
      return models.map(toAvailableModel);
    }
    const groups = await Promise.all(
      this.#registry
        .listProviders()
        .map((provider) => availableForProvider(this.#registry, provider.id, authOptions)),
    );
    return groups.flat().map(toAvailableModel);
  }

  public async isAvailable(ref: ModelReference, options?: AuthOperationOptions): Promise<boolean> {
    options?.signal?.throwIfAborted();
    const key = normalizeKey(ref);
    if (key === undefined) {
      return false;
    }
    const provider = key.slice(0, key.indexOf('/'));
    const models = await availableForProvider(this.#registry, provider, options);
    return models.some((model) => modelReferenceKey(model) === key);
  }
}
