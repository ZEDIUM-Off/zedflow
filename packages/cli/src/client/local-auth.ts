import {
  AuthFileStorage,
  createHostAuthContext,
  LayeredCredentialStore,
  ModelRegistry,
  type AuthContext,
  type AuthInteraction,
  type CredentialStatusEntry,
  type CredentialStore,
  type Provider,
} from '@zf/ai';
import type { ScopePaths } from '@zf/config';
import type {
  TuiAuthCapability,
  TuiAuthInteraction,
  TuiAuthProvider,
  TuiAuthProviderStatus,
} from '@zf/tui';
import {
  createTargetedCredentialStore,
  getOrCreateDeviceId,
  toPlainAuthInteraction,
} from '../commands/auth-interaction.ts';

export interface LocalTuiAuthOptions {
  readonly paths: ScopePaths;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly createRegistry?: (
    credentials: CredentialStore,
    authContext: AuthContext,
  ) => ModelRegistry;
}

const defaultRegistry = (credentials: CredentialStore, authContext: AuthContext): ModelRegistry =>
  new ModelRegistry({ credentials, authContext });

const statusFor = (
  entries: readonly CredentialStatusEntry[],
  providerId: string,
): TuiAuthProviderStatus | undefined => {
  const matching = entries.filter(
    (entry) =>
      entry.providerId === providerId &&
      entry.profile === undefined &&
      entry.machineId === undefined,
  );
  const chosen = matching.find((entry) => entry.type === 'oauth') ?? matching[0];
  if (chosen === undefined) {
    return undefined;
  }
  return {
    kind: 'configured',
    type: chosen.type,
    ...(chosen.type === 'oauth' ? { source: 'OAuth' } : { source: chosen.scope }),
  };
};

const toTuiProvider = (
  provider: Provider,
  entries: readonly CredentialStatusEntry[],
): TuiAuthProvider | undefined => {
  const oauth = provider.auth.oauth;
  if (oauth === undefined) {
    return undefined;
  }
  const status = statusFor(entries, provider.id);
  return {
    id: provider.id,
    name: oauth.name,
    ...(oauth.loginLabel !== undefined ? { loginLabel: oauth.loginLabel } : {}),
    ...(oauth.signedInLabel !== undefined ? { signedInLabel: oauth.signedInLabel } : {}),
    ...(oauth.isSubscription !== undefined ? { isSubscription: oauth.isSubscription } : {}),
    ...(status !== undefined ? { status } : {}),
  };
};

/** Trusted local CLI auth capability backed by Zedflow global auth.json and Pi ModelRegistry. */
export class LocalTuiAuth implements TuiAuthCapability {
  readonly #paths: ScopePaths;
  readonly #env: Readonly<Record<string, string | undefined>>;
  readonly #createRegistry: (
    credentials: CredentialStore,
    authContext: AuthContext,
  ) => ModelRegistry;

  public constructor(options: LocalTuiAuthOptions) {
    this.#paths = options.paths;
    this.#env = options.env;
    this.#createRegistry = options.createRegistry ?? defaultRegistry;
  }

  public async listProviders(signal?: AbortSignal): Promise<readonly TuiAuthProvider[]> {
    signal?.throwIfAborted();
    const store = new LayeredCredentialStore({ paths: this.#paths, env: this.#env });
    const registry = this.#createRegistry(
      store.toPiCredentialStore(),
      createHostAuthContext(this.#env),
    );
    await registry.loadFromPaths(this.#paths);
    signal?.throwIfAborted();
    const entries = await store.listEntries(signal ? { signal } : undefined);
    signal?.throwIfAborted();
    return registry
      .listProviders()
      .map((provider) => toTuiProvider(provider, entries))
      .filter((provider): provider is TuiAuthProvider => provider !== undefined)
      .sort((left, right) => left.id.localeCompare(right.id));
  }

  public async login(providerId: string, interaction: TuiAuthInteraction): Promise<void> {
    interaction.signal.throwIfAborted();
    const storage = new AuthFileStorage(this.#paths.authFile('global'));
    const registry = this.#createRegistry(
      createTargetedCredentialStore(storage, providerId),
      createHostAuthContext(this.#env),
    );
    await registry.loadFromPaths(this.#paths);
    interaction.signal.throwIfAborted();
    const plain = toPlainAuthInteraction(interaction satisfies AuthInteraction);
    try {
      await registry.piModels.login(providerId, 'oauth', plain, {
        getDeviceId: () => getOrCreateDeviceId(this.#paths.globalDir),
      });
    } catch {
      if (interaction.signal.aborted) {
        throw new Error('Login cancelled');
      }
      throw new Error('OAuth login failed');
    }
  }
}

export const createLocalTuiAuth = (options: LocalTuiAuthOptions): TuiAuthCapability =>
  new LocalTuiAuth(options);
