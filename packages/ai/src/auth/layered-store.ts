import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from '@earendil-works/pi-ai';
import type { DiskScope, ScopePaths } from '@zf/config';
import { AuthFileStorage } from './auth-storage.ts';
import { AuthValueResolver } from './value-resolver.ts';

export type AuthScope = 'env' | 'project' | 'global';

export interface ResolvedCredential {
  readonly credential: Credential;
  readonly scope: AuthScope;
  readonly source: string;
}

export interface LayeredCredentialStoreOptions {
  readonly globalStorage?: AuthFileStorage;
  readonly projectStorage?: AuthFileStorage;
  readonly paths?: ScopePaths;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly envVarMap?: Readonly<Record<string, readonly string[]>>;
  readonly resolver?: AuthValueResolver;
  readonly defaultWriteScope?: DiskScope;
}

const DEFAULT_ENV_VARS: Readonly<Record<string, readonly string[]>> = {
  anthropic: ['ANTHROPIC_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  openrouter: ['OPENROUTER_API_KEY'],
  groq: ['GROQ_API_KEY'],
  xai: ['XAI_API_KEY'],
  mistral: ['MISTRAL_API_KEY'],
  deepseek: ['DEEPSEEK_API_KEY'],
};

const assertNotAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) {
    throw new Error('Credential store operation aborted');
  }
};

const pickStorage = (
  explicit: AuthFileStorage | undefined,
  paths: ScopePaths | undefined,
  scope: DiskScope,
): AuthFileStorage | undefined =>
  explicit ?? (paths !== undefined ? new AuthFileStorage(paths.authFile(scope)) : undefined);

const candidateEnvVars = (
  providerId: string,
  envVarMap: Readonly<Record<string, readonly string[]>>,
): readonly string[] => {
  const mapped = envVarMap[providerId] ?? DEFAULT_ENV_VARS[providerId];
  if (mapped !== undefined) {
    return mapped;
  }
  return [`${providerId.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`];
};

const buildApiKeyCredential = (
  key: string | undefined,
  env: Record<string, string>,
): Credential => ({
  type: 'api_key',
  ...(key !== undefined ? { key } : {}),
  ...(Object.keys(env).length > 0 ? { env } : {}),
});

const resolveStoredEntry = async (
  entry: Credential,
  resolver: AuthValueResolver,
  signal: AbortSignal | undefined,
): Promise<Credential | undefined> => {
  if (entry.type === 'oauth') {
    return entry;
  }
  const key = entry.key !== undefined ? await resolver.resolve(entry.key, signal) : undefined;
  const env = entry.env !== undefined ? await resolver.resolveRecord(entry.env, signal) : {};
  if (entry.key !== undefined && key === undefined && Object.keys(env).length === 0) {
    return undefined;
  }
  return buildApiKeyCredential(key, env);
};

export class LayeredCredentialStore implements CredentialStore {
  readonly #globalStorage: AuthFileStorage | undefined;
  readonly #projectStorage: AuthFileStorage | undefined;
  readonly #env: Readonly<Record<string, string | undefined>>;
  readonly #envVarMap: Readonly<Record<string, readonly string[]>>;
  readonly #resolver: AuthValueResolver;
  readonly #defaultWriteScope: DiskScope;

  public constructor(options: LayeredCredentialStoreOptions = {}) {
    this.#globalStorage = pickStorage(options.globalStorage, options.paths, 'global');
    this.#projectStorage = pickStorage(options.projectStorage, options.paths, 'project');
    this.#env = options.env ?? {};
    this.#envVarMap = options.envVarMap ?? {};
    this.#resolver = options.resolver ?? new AuthValueResolver({ env: this.#env });
    this.#defaultWriteScope = options.defaultWriteScope ?? 'global';
  }

  public async resolveWithProvenance(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<ResolvedCredential | undefined> {
    assertNotAborted(options?.signal);
    const fromEnv = this.#resolveFromEnv(providerId);
    if (fromEnv !== undefined) {
      return fromEnv;
    }
    const fromProject = await this.#resolveFromStorage(
      this.#projectStorage,
      'project',
      providerId,
      options?.signal,
    );
    return (
      fromProject ??
      (await this.#resolveFromStorage(this.#globalStorage, 'global', providerId, options?.signal))
    );
  }

  public async read(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    return (await this.resolveWithProvenance(providerId, options))?.credential;
  }

  public async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    assertNotAborted(options?.signal);
    const merged = new Map<string, CredentialInfo>();
    const stored = [
      ...((await this.#globalStorage?.list()) ?? []),
      ...((await this.#projectStorage?.list()) ?? []),
    ];
    for (const item of stored) {
      merged.set(item.providerId, item);
    }
    for (const providerId of this.#envProviderIds()) {
      merged.set(providerId, { providerId, type: 'api_key' });
    }
    return [...merged.values()].sort((a, b) => a.providerId.localeCompare(b.providerId));
  }

  public async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    assertNotAborted(options?.signal);
    return (await this.#pickWriteStorage(providerId)).modify(providerId, fn);
  }

  public async delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    assertNotAborted(options?.signal);
    await this.#projectStorage?.remove(providerId);
    await this.#globalStorage?.remove(providerId);
  }

  public toPiCredentialStore(): CredentialStore {
    return {
      read: (providerId, options) => this.read(providerId, options),
      list: (options) => this.list(options),
      modify: (providerId, fn, options) => this.modify(providerId, fn, options),
      delete: (providerId, options) => this.delete(providerId, options),
    };
  }

  #envProviderIds(): readonly string[] {
    const candidates = new Set([...Object.keys(DEFAULT_ENV_VARS), ...Object.keys(this.#envVarMap)]);
    return [...candidates].filter((id) => this.#resolveFromEnv(id) !== undefined);
  }

  #resolveFromEnv(providerId: string): ResolvedCredential | undefined {
    for (const varName of candidateEnvVars(providerId, this.#envVarMap)) {
      const value = this.#env[varName];
      if (value !== undefined && value.length > 0) {
        return { credential: { type: 'api_key', key: value }, scope: 'env', source: varName };
      }
    }
    return undefined;
  }

  async #resolveFromStorage(
    storage: AuthFileStorage | undefined,
    scope: 'project' | 'global',
    providerId: string,
    signal: AbortSignal | undefined,
  ): Promise<ResolvedCredential | undefined> {
    const raw = await storage?.get(providerId);
    if (storage === undefined || raw === undefined) {
      return undefined;
    }
    const credential = await resolveStoredEntry(raw, this.#resolver, signal);
    return credential !== undefined ? { credential, scope, source: storage.filePath } : undefined;
  }

  async #pickWriteStorage(providerId: string): Promise<AuthFileStorage> {
    if (this.#projectStorage !== undefined) {
      const inProject = await this.#projectStorage.has(providerId);
      if (inProject || this.#defaultWriteScope === 'project') {
        return this.#projectStorage;
      }
    }
    const fallback = this.#globalStorage ?? this.#projectStorage;
    if (fallback === undefined) {
      throw new Error('LayeredCredentialStore has no writable AuthFileStorage configured');
    }
    return fallback;
  }
}
