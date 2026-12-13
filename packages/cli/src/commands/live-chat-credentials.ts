import {
  type AuthResult,
  type Credential,
  CredentialBarrier,
  type LayeredCredentialStore,
  type ModelRegistry,
} from '@zf/ai';
import { isSensitiveKey } from '@zf/config';
import type { PiModelCallerOptions } from '@zf/kit';

type LiveCredentialResolver = NonNullable<PiModelCallerOptions['resolveCredentials']>;
type LiveCredentialRequest = Parameters<LiveCredentialResolver>[0];
type LiveCredentialSnapshot = Awaited<ReturnType<LiveCredentialResolver>>;

const AUTH_SCHEME_PATTERN = /^(?:Bearer|Basic|Token)\s+(.+)$/i;

const isLiteralKey = (key: string | undefined): key is string =>
  key !== undefined && key.length > 0 && !key.startsWith('$') && !key.startsWith('!');

const sealStoredCredential = (
  barrier: CredentialBarrier,
  slot: string,
  credential: Credential,
): void => {
  if (credential.type === 'oauth') {
    barrier.seal(slot, { access: credential.access, refresh: credential.refresh });
  } else if (isLiteralKey(credential.key)) {
    barrier.seal(slot, { apiKey: credential.key });
  }
};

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

const sealResolvedAuth = (
  barrier: CredentialBarrier,
  provider: string,
  resolved: AuthResult,
): void => {
  if (resolved.auth.apiKey !== undefined && resolved.auth.apiKey.length > 0) {
    barrier.seal(`${provider}:apiKey`, { apiKey: resolved.auth.apiKey });
  }
  const authHeaders =
    resolved.auth.headers !== undefined ? extractSensitiveEntries(resolved.auth.headers) : {};
  if (Object.keys(authHeaders).length > 0) {
    barrier.seal(`${provider}:headers`, { headers: authHeaders });
  }
  const envSecrets = resolved.env !== undefined ? extractSensitiveEntries(resolved.env) : {};
  if (Object.keys(envSecrets).length > 0) {
    barrier.seal(`${provider}:env`, { headers: envSecrets });
  }
};

const buildAuthError = (
  error: unknown,
  signal: AbortSignal | undefined,
): { stopReason: 'aborted' | 'error'; errorMessage: string } => ({
  stopReason: signal?.aborted ? 'aborted' : 'error',
  errorMessage: error instanceof Error ? error.message : String(error),
});

/** Resolves live per-call Pi auth and returns an isolated redaction barrier snapshot. */
export class LiveChatCredentials {
  readonly #registry: ModelRegistry;
  readonly #store: LayeredCredentialStore;

  public constructor(registry: ModelRegistry, store: LayeredCredentialStore) {
    this.#registry = registry;
    this.#store = store;
  }

  public async resolve(request: LiveCredentialRequest): Promise<LiveCredentialSnapshot> {
    const barrier = new CredentialBarrier();
    const authOptions = request.signal !== undefined ? { signal: request.signal } : undefined;
    try {
      await this.#sealStored(barrier, request.model.provider, 'before', authOptions);
      const resolved = await this.#registry.piModels.getAuth(request.model, authOptions);
      if (resolved !== undefined) {
        sealResolvedAuth(barrier, request.model.provider, resolved);
      }
      await this.#sealStored(barrier, request.model.provider, 'after', authOptions);
      return { credentials: barrier };
    } catch (error) {
      return { credentials: barrier, authError: buildAuthError(error, request.signal) };
    }
  }

  async #sealStored(
    barrier: CredentialBarrier,
    provider: string,
    suffix: string,
    authOptions: { signal: AbortSignal } | undefined,
  ): Promise<void> {
    const stored = await this.#store.peekStored(provider, authOptions);
    if (stored !== undefined) {
      sealStoredCredential(barrier, `${provider}:${suffix}`, stored.credential);
    }
  }
}
