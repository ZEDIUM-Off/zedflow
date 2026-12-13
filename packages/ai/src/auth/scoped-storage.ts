import type { Credential, CredentialInfo } from '@earendil-works/pi-ai';
import type { DiskScope, ScopePaths } from '@zf/config';
import { AuthFileStorage } from './auth-storage.ts';
import { parseAuthKey } from './credential-key.ts';
import type { ParsedAuthKey } from './credential-key.ts';
import { resolveStoredCredential } from './credential-resolution.ts';
import type { CredentialStatusEntry, ResolvedCredential } from './credential-resolution.ts';
import type { AuthValueResolver } from './value-resolver.ts';

export interface ScopedAuthStorageOptions {
  readonly globalStorage?: AuthFileStorage;
  readonly projectStorage?: AuthFileStorage;
  readonly paths?: ScopePaths;
  readonly resolver: AuthValueResolver;
  readonly defaultWriteScope?: DiskScope;
}

const pickStorage = (
  explicit: AuthFileStorage | undefined,
  paths: ScopePaths | undefined,
  scope: DiskScope,
): AuthFileStorage | undefined =>
  explicit ?? (paths !== undefined ? new AuthFileStorage(paths.authFile(scope)) : undefined);

const toResolvedCredential = (
  credential: Credential,
  scope: DiskScope,
  source: string,
  parsed: ParsedAuthKey,
): ResolvedCredential => ({
  credential,
  scope,
  source,
  key: parsed.rawKey,
  ...(parsed.profile !== undefined ? { profile: parsed.profile } : {}),
  ...(parsed.machineId !== undefined ? { machineId: parsed.machineId } : {}),
});

const toStatusEntry = (
  item: CredentialInfo,
  scope: DiskScope,
  source: string,
): CredentialStatusEntry => {
  const parsed = parseAuthKey(item.providerId);
  return {
    key: parsed.rawKey,
    providerId: parsed.providerId,
    ...(parsed.profile !== undefined ? { profile: parsed.profile } : {}),
    ...(parsed.machineId !== undefined ? { machineId: parsed.machineId } : {}),
    type: item.type,
    scope,
    source,
  };
};

const appendStorageEntries = async (
  merged: Map<string, CredentialStatusEntry>,
  storage: AuthFileStorage | undefined,
  scope: DiskScope,
): Promise<void> => {
  if (storage === undefined) {
    return;
  }
  for (const item of await storage.list()) {
    const entry = toStatusEntry(item, scope, storage.filePath);
    merged.set(entry.key, entry);
  }
};

export class ScopedAuthStorage {
  readonly #globalStorage: AuthFileStorage | undefined;
  readonly #projectStorage: AuthFileStorage | undefined;
  readonly #resolver: AuthValueResolver;
  readonly #defaultWriteScope: DiskScope;

  public constructor(options: ScopedAuthStorageOptions) {
    this.#globalStorage = pickStorage(options.globalStorage, options.paths, 'global');
    this.#projectStorage = pickStorage(options.projectStorage, options.paths, 'project');
    this.#resolver = options.resolver;
    this.#defaultWriteScope = options.defaultWriteScope ?? 'global';
  }

  public async resolveKey(
    parsed: ParsedAuthKey,
    signal: AbortSignal | undefined,
  ): Promise<ResolvedCredential | undefined> {
    return (
      (await this.#resolveFromStorage(this.#projectStorage, 'project', parsed, signal)) ??
      (await this.#resolveFromStorage(this.#globalStorage, 'global', parsed, signal))
    );
  }

  public async listEntries(): Promise<readonly CredentialStatusEntry[]> {
    const merged = new Map<string, CredentialStatusEntry>();
    await appendStorageEntries(merged, this.#globalStorage, 'global');
    await appendStorageEntries(merged, this.#projectStorage, 'project');
    return [...merged.values()];
  }

  public async locateKey(
    parsed: ParsedAuthKey,
  ): Promise<{ readonly scope: DiskScope; readonly credential: Credential } | undefined> {
    const project = await this.#projectStorage?.get(parsed.rawKey);
    if (project !== undefined) {
      return { scope: 'project', credential: project };
    }
    const global = await this.#globalStorage?.get(parsed.rawKey);
    return global !== undefined ? { scope: 'global', credential: global } : undefined;
  }

  public async modify(
    key: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    scope?: DiskScope,
    signal?: AbortSignal,
  ): Promise<Credential | undefined> {
    const storage =
      scope !== undefined ? this.#requireScopeStorage(scope) : await this.#pickWriteStorage(key);
    return storage.modify(key, fn, signal);
  }

  public async delete(key: string): Promise<void> {
    await this.#projectStorage?.remove(key);
    await this.#globalStorage?.remove(key);
  }

  #requireScopeStorage(scope: DiskScope): AuthFileStorage {
    const storage = scope === 'project' ? this.#projectStorage : this.#globalStorage;
    if (storage === undefined) {
      throw new Error(`LayeredCredentialStore has no ${scope} AuthFileStorage configured`);
    }
    return storage;
  }

  async #resolveFromStorage(
    storage: AuthFileStorage | undefined,
    scope: DiskScope,
    parsed: ParsedAuthKey,
    signal: AbortSignal | undefined,
  ): Promise<ResolvedCredential | undefined> {
    const raw = await storage?.get(parsed.rawKey);
    if (storage === undefined || raw === undefined) {
      return undefined;
    }
    const credential = await resolveStoredCredential(raw, this.#resolver, signal);
    return credential !== undefined
      ? toResolvedCredential(credential, scope, storage.filePath, parsed)
      : undefined;
  }

  async #pickWriteStorage(key: string): Promise<AuthFileStorage> {
    if (this.#projectStorage !== undefined) {
      const inProject = await this.#projectStorage.has(key);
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
