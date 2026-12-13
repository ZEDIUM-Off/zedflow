import {
  type AuthResult,
  type Credential,
  CredentialBarrier,
  createModels,
  type LayeredCredentialStore,
  type ModelRegistry,
  type Models,
  type SealedSecretInput,
} from '@zf/ai';
import { isSensitiveKey } from '@zf/config';
import type { PiModelCallerOptions } from '@zf/kit';

type LiveCredentialResolver = NonNullable<PiModelCallerOptions['resolveCredentials']>;
type LiveCredentialRequest = Parameters<LiveCredentialResolver>[0];
type LiveCredentialSnapshot = Awaited<ReturnType<LiveCredentialResolver>>;
type SecretSealer = (slot: string, secret: SealedSecretInput) => void;

const AUTH_SCHEME_PATTERN = /^(?:Bearer|Basic|Token)\s+(.+)$/i;

const addSensitiveEntry = (
  headers: Record<string, string>,
  name: string,
  value: string | null | undefined,
): void => {
  if (typeof value !== 'string' || value.length === 0 || !isSensitiveKey(name)) {
    return;
  }
  headers[name] = value;
  const stripped = AUTH_SCHEME_PATTERN.exec(value)?.[1]?.trim();
  if (stripped !== undefined && stripped.length > 0) {
    headers[`${name}:token`] = stripped;
  }
};

const extractSensitiveEntries = (
  record: Readonly<Record<string, string | null | undefined>>,
): Record<string, string> => {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(record)) {
    addSensitiveEntry(headers, name, value);
  }
  return headers;
};

const sealStoredCredential = (seal: SecretSealer, slot: string, credential: Credential): void => {
  if (credential.type === 'oauth') {
    seal(slot, { access: credential.access, refresh: credential.refresh });
    return;
  }
  const envSecrets = credential.env !== undefined ? extractSensitiveEntries(credential.env) : {};
  const hasKey = credential.key !== undefined && credential.key.length > 0;
  const hasEnv = Object.keys(envSecrets).length > 0;
  if (hasKey || hasEnv) {
    seal(slot, {
      ...(hasKey ? { apiKey: credential.key } : {}),
      ...(hasEnv ? { headers: envSecrets } : {}),
    });
  }
};

const sealResolvedAuth = (seal: SecretSealer, provider: string, resolved: AuthResult): void => {
  if (resolved.auth.apiKey !== undefined && resolved.auth.apiKey.length > 0) {
    seal(`${provider}:apiKey`, { apiKey: resolved.auth.apiKey });
  }
  const authHeaders =
    resolved.auth.headers !== undefined ? extractSensitiveEntries(resolved.auth.headers) : {};
  if (Object.keys(authHeaders).length > 0) {
    seal(`${provider}:headers`, { headers: authHeaders });
  }
  const envSecrets = resolved.env !== undefined ? extractSensitiveEntries(resolved.env) : {};
  if (Object.keys(envSecrets).length > 0) {
    seal(`${provider}:env`, { headers: envSecrets });
  }
};

const buildSnapshotStreamTarget = (
  registry: ModelRegistry,
  providerId: string,
  resolved: AuthResult | undefined,
): Pick<Models, 'streamSimple'> | undefined => {
  const original = registry.getProvider(providerId);
  if (original === undefined) {
    return undefined;
  }
  const snapshotModels = createModels();
  snapshotModels.setProvider({
    ...original,
    auth: {
      apiKey: {
        name: original.name,
        resolve: async () => resolved,
      },
    },
  });
  return snapshotModels;
};

const buildAuthError = (
  error: unknown,
  signal: AbortSignal | undefined,
  barrier: CredentialBarrier,
): { stopReason: 'aborted' | 'error'; errorMessage: string } => {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const sanitized = barrier.sanitizeForTrace(rawMessage);
  return {
    stopReason: signal?.aborted ? 'aborted' : 'error',
    errorMessage: typeof sanitized === 'string' ? sanitized : rawMessage,
  };
};

/** Resolves live per-call Pi auth once, updates bounded shared redaction slots, and returns an isolated call snapshot. */
export class LiveChatCredentials {
  readonly #registry: ModelRegistry;
  readonly #store: LayeredCredentialStore;
  readonly #shared: CredentialBarrier;

  public constructor(
    registry: ModelRegistry,
    store: LayeredCredentialStore,
    shared: CredentialBarrier = new CredentialBarrier(),
  ) {
    this.#registry = registry;
    this.#store = store;
    this.#shared = shared;
  }

  public async resolve(request: LiveCredentialRequest): Promise<LiveCredentialSnapshot> {
    const snapshot = this.#shared.clone();
    const seal = this.#createSealer(snapshot);
    try {
      return await this.#resolveLive(request, snapshot, seal);
    } catch (error) {
      await this.#sealStored(seal, request.model.provider, 'after', undefined).catch(() => {});
      return {
        credentials: snapshot,
        authError: buildAuthError(error, request.signal, snapshot),
      };
    }
  }

  #createSealer(snapshot: CredentialBarrier): SecretSealer {
    return (slot, secret) => {
      this.#shared.seal(slot, secret);
      snapshot.seal(slot, secret);
    };
  }

  async #resolveLive(
    request: LiveCredentialRequest,
    snapshot: CredentialBarrier,
    seal: SecretSealer,
  ): Promise<LiveCredentialSnapshot> {
    const provider = request.model.provider;
    const authOptions = request.signal !== undefined ? { signal: request.signal } : undefined;
    await this.#sealStored(seal, provider, 'before', authOptions);
    const resolved = await this.#registry.piModels.getAuth(request.model, authOptions);
    if (resolved !== undefined) {
      sealResolvedAuth(seal, provider, resolved);
    }
    await this.#sealStored(seal, provider, 'after', authOptions);
    const streamTarget = buildSnapshotStreamTarget(this.#registry, provider, resolved);
    return {
      credentials: snapshot,
      ...(streamTarget !== undefined ? { streamTarget } : {}),
    };
  }

  async #sealStored(
    seal: SecretSealer,
    provider: string,
    suffix: string,
    authOptions: { signal: AbortSignal } | undefined,
  ): Promise<void> {
    const stored = await this.#store.peekStored(provider, authOptions);
    if (stored !== undefined) {
      sealStoredCredential(seal, `${provider}:${suffix}`, stored.credential);
    }
  }
}
