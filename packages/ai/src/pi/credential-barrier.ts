import { isSensitiveKey, redactSensitive } from '@zf/config';
import { credentialStream } from './credential-barrier-stream.ts';

const REDACTED = '[REDACTED]';
const EXTRA_SECRET_KEYS = new Set(['access', 'refresh']);

export interface SealedSecret {
  readonly apiKey?: string;
  readonly token?: string;
  readonly access?: string;
  readonly refresh?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export type SealedSecretInput = string | SealedSecret;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isBarrierSecretKey = (key: string): boolean =>
  isSensitiveKey(key) || EXTRA_SECRET_KEYS.has(key.toLowerCase());

const scrubString = (text: string, values: readonly string[]): string => {
  let result = text;
  for (const secret of values) {
    if (result.includes(secret)) {
      result = result.split(secret).join(REDACTED);
    }
  }
  return result;
};

const scrubObject = (
  record: Record<string, unknown>,
  values: readonly string[],
  seen: WeakSet<object>,
): Record<string, unknown> => {
  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(record)) {
    const shouldRedact = isBarrierSecretKey(key) && nested !== undefined && nested !== null;
    output[key] = shouldRedact ? REDACTED : scrubNode(nested, values, seen);
  }
  return output;
};

const scrubNode = (value: unknown, values: readonly string[], seen: WeakSet<object>): unknown => {
  if (typeof value === 'string') {
    return scrubString(value, values);
  }
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return value;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => scrubNode(item, values, seen));
  }
  return isPlainObject(value) ? scrubObject(value, values, seen) : value;
};

const findLeakInObject = (
  record: Record<string, unknown>,
  values: readonly string[],
  path: string,
  seen: WeakSet<object>,
): string | undefined => {
  for (const [key, nested] of Object.entries(record)) {
    const nextPath = path.length > 0 ? `${path}.${key}` : key;
    const isPresent = nested !== undefined && nested !== null && nested !== REDACTED;
    if (isBarrierSecretKey(key) && isPresent) {
      return `sensitive field "${nextPath}"`;
    }
    const leak = findLeak(nested, values, nextPath, seen);
    if (leak !== undefined) {
      return leak;
    }
  }
  return undefined;
};

const findLeakInString = (
  value: string,
  values: readonly string[],
  path: string,
): string | undefined =>
  values.some((secret) => value.includes(secret))
    ? `sealed secret value at "${path || '<root>'}"`
    : undefined;

const findLeak = (
  value: unknown,
  values: readonly string[],
  path: string,
  seen: WeakSet<object>,
): string | undefined => {
  if (typeof value === 'string') {
    return findLeakInString(value, values, path);
  }
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return undefined;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value
      .map((item, idx) => findLeak(item, values, `${path}[${String(idx)}]`, seen))
      .find((entry) => entry !== undefined);
  }
  return isPlainObject(value) ? findLeakInObject(value, values, path, seen) : undefined;
};

export class CredentialBarrier {
  readonly #secrets = new Map<string, SealedSecret>();

  public seal(provider: string, secret: SealedSecretInput): void {
    const key = provider.trim();
    if (key.length === 0) {
      throw new Error('Provider name must be non-empty when sealing credentials');
    }
    this.#secrets.set(key, this.#normalize(secret));
  }

  public resolve(provider: string): SealedSecret | undefined {
    const entry = this.#secrets.get(provider);
    return entry !== undefined ? this.#normalize(entry) : undefined;
  }

  #normalize(input: SealedSecretInput): SealedSecret {
    if (typeof input === 'string') {
      return { apiKey: input };
    }
    return {
      ...(input.apiKey !== undefined ? { apiKey: input.apiKey } : {}),
      ...(input.token !== undefined ? { token: input.token } : {}),
      ...(input.access !== undefined ? { access: input.access } : {}),
      ...(input.refresh !== undefined ? { refresh: input.refresh } : {}),
      ...(input.headers !== undefined ? { headers: { ...input.headers } } : {}),
    };
  }

  public has(provider: string): boolean {
    return this.#secrets.has(provider);
  }

  public clear(provider?: string): void {
    if (provider === undefined) {
      this.#secrets.clear();
      return;
    }
    this.#secrets.delete(provider);
  }

  /** Returns an independent copy of currently sealed entries for per-call isolation. */
  public clone(): CredentialBarrier {
    const copy = new CredentialBarrier();
    for (const [provider, secret] of this.#secrets.entries()) {
      copy.#secrets.set(provider, this.#normalize(secret));
    }
    return copy;
  }

  public assertNoSecrets(payload: unknown): void {
    const leak = findLeak(payload, this.#registeredValues(), '', new WeakSet<object>());
    if (leak !== undefined) {
      throw new Error(`Credential barrier violation: detected ${leak}`);
    }
  }

  public sanitizeForTrace(payload: unknown): unknown {
    const redacted = redactSensitive(payload);
    return scrubNode(redacted, this.#registeredValues(), new WeakSet<object>());
  }

  /** Captures sealed values for one call. Flush only on success; discard on abort/error. */
  public createStreamingRedactor(): ReturnType<typeof credentialStream> {
    return credentialStream(this.#registeredValues());
  }

  #registeredValues(): readonly string[] {
    const unique = new Set<string>();
    for (const secret of this.#secrets.values()) {
      const headers = secret.headers !== undefined ? Object.values(secret.headers) : [];
      const candidates = [secret.apiKey, secret.token, secret.access, secret.refresh, ...headers];
      for (const value of candidates) {
        if (typeof value === 'string' && value.length > 0) {
          unique.add(value);
        }
      }
    }
    return [...unique].sort((left, right) => right.length - left.length);
  }
}
