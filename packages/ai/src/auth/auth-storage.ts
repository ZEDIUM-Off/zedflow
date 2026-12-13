import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type {
  ApiKeyCredential,
  Credential,
  CredentialInfo,
  OAuthCredential,
} from '@earendil-works/pi-ai';
import { AtomicConfigWriter, ConfigValidationError, JsonConfigLoader } from '@zf/config';
import { lock } from 'proper-lockfile';
import { serializeFileLock } from './file-lock-queue.ts';

const AUTH_FILE_MODE = 0o600;
const AUTH_DIR_MODE = 0o700;

export interface AuthFileStorageOptions {
  readonly lockRetries?: number;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const authError = (path: string, message: string, file: string): ConfigValidationError =>
  new ConfigValidationError(
    [{ path, message, code: 'invalid_auth_entry', file }],
    'Invalid auth file',
  );

const assertProviderName = (provider: string): string => {
  const trimmed = provider.trim();
  if (trimmed.length === 0) {
    throw new Error('Provider name must be non-empty');
  }
  return trimmed;
};

const parseStringRecord = (
  raw: Record<string, unknown>,
  path: string,
  file: string,
): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') {
      throw authError(`${path}.${key}`, 'Expected string value', file);
    }
    result[key] = value;
  }
  return result;
};

const parseApiKeyEntry = (
  raw: Record<string, unknown>,
  provider: string,
  file: string,
): ApiKeyCredential => {
  const key = raw['key'];
  const env = raw['env'];
  if (key !== undefined && typeof key !== 'string') {
    throw authError(`${provider}.key`, 'Expected string API key', file);
  }
  if (env !== undefined && !isPlainObject(env)) {
    throw authError(`${provider}.env`, 'Expected record of strings for env', file);
  }
  const parsedEnv = env !== undefined ? parseStringRecord(env, `${provider}.env`, file) : undefined;
  return {
    type: 'api_key',
    ...(key !== undefined ? { key } : {}),
    ...(parsedEnv !== undefined ? { env: parsedEnv } : {}),
  };
};

const parseOAuthEntry = (
  raw: Record<string, unknown>,
  provider: string,
  file: string,
): OAuthCredential => {
  const access = raw['access'];
  const refresh = raw['refresh'];
  const expires = raw['expires'];
  if (typeof access !== 'string' || typeof refresh !== 'string' || typeof expires !== 'number') {
    throw authError(
      provider,
      'OAuth entry requires string access/refresh and numeric expires',
      file,
    );
  }
  return { ...raw, type: 'oauth', access, refresh, expires };
};

const parseAuthFile = (raw: unknown, file: string): Record<string, Credential> => {
  if (!isPlainObject(raw)) {
    throw authError('', 'Expected JSON object mapping provider ids to credentials', file);
  }
  const output: Record<string, Credential> = {};
  for (const [provider, entry] of Object.entries(raw)) {
    if (!isPlainObject(entry)) {
      throw authError(provider, 'Expected credential object', file);
    }
    const type = entry['type'];
    if (type === 'api_key') {
      output[provider] = parseApiKeyEntry(entry, provider, file);
    } else if (type === 'oauth') {
      output[provider] = parseOAuthEntry(entry, provider, file);
    } else {
      throw authError(`${provider}.type`, 'Expected "api_key" or "oauth"', file);
    }
  }
  return output;
};

export class AuthFileStorage {
  readonly #filePath: string;
  readonly #writer = new AtomicConfigWriter();
  readonly #loader = new JsonConfigLoader();
  readonly #lockRetries: number;

  public constructor(filePath: string, options: AuthFileStorageOptions = {}) {
    this.#filePath = filePath;
    this.#lockRetries = options.lockRetries ?? 5;
  }

  public get filePath(): string {
    return this.#filePath;
  }

  public async get(provider: string): Promise<Credential | undefined> {
    return (await this.#readAll())[provider];
  }

  public async has(provider: string): Promise<boolean> {
    return (await this.get(provider)) !== undefined;
  }

  public async listProviders(): Promise<readonly string[]> {
    return Object.keys(await this.#readAll()).sort();
  }

  public async list(): Promise<readonly CredentialInfo[]> {
    const entries = await this.#readAll();
    return Object.entries(entries)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([providerId, credential]) => ({ providerId, type: credential.type }));
  }

  public async set(provider: string, entry: Credential): Promise<void> {
    const key = assertProviderName(provider);
    await this.#withLock(async () => {
      const entries = await this.#readAll();
      entries[key] = entry;
      await this.#writer.writeJson(this.#filePath, entries, {
        mode: AUTH_FILE_MODE,
        dirMode: AUTH_DIR_MODE,
      });
    });
  }

  public async remove(provider: string): Promise<boolean> {
    const key = assertProviderName(provider);
    return this.#withLock(async () => {
      const entries = await this.#readAll();
      if (!(key in entries)) {
        return false;
      }
      delete entries[key];
      await this.#writer.writeJson(this.#filePath, entries, {
        mode: AUTH_FILE_MODE,
        dirMode: AUTH_DIR_MODE,
      });
      return true;
    });
  }

  public async modify(
    provider: string,
    updater: (current: Credential | undefined) => Promise<Credential | undefined>,
    signal?: AbortSignal,
  ): Promise<Credential | undefined> {
    const key = assertProviderName(provider);
    return this.#withLock(async () => {
      const entries = await this.#readAll();
      const current = entries[key];
      const next = await updater(current);
      if (next === undefined) {
        return current;
      }
      entries[key] = next;
      await this.#writer.writeJson(this.#filePath, entries, {
        mode: AUTH_FILE_MODE,
        dirMode: AUTH_DIR_MODE,
      });
      return next;
    }, signal);
  }

  async #readAll(): Promise<Record<string, Credential>> {
    const parsed = await this.#loader.readOptionalJson(this.#filePath);
    return parsed === undefined ? {} : parseAuthFile(parsed, this.#filePath);
  }

  async #withLock<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return serializeFileLock(
      this.#filePath,
      async () => {
        const dir = dirname(this.#filePath);
        await mkdir(dir, { recursive: true, mode: AUTH_DIR_MODE });
        const release = await lock(dir, {
          lockfilePath: `${this.#filePath}.lock`,
          retries: { retries: this.#lockRetries, minTimeout: 20, maxTimeout: 150 },
        });
        try {
          return await work();
        } finally {
          await release();
        }
      },
      signal,
    );
  }
}
