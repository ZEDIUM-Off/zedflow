import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from '@earendil-works/pi-ai';
import type { DiskScope, ScopePaths } from '@zf/config';
import type { AuthFileStorage } from './auth-storage.ts';
import { parseAuthKey } from './credential-key.ts';
import type { ParsedAuthKey } from './credential-key.ts';
import {
  collectEnvStatusEntries,
  contextCandidateKeys,
  resolveEnvCredential,
  selectContextCredentials,
} from './credential-resolution.ts';
import type {
  AuthResolutionContext,
  AuthScope,
  CredentialStatusEntry,
  ResolvedCredential,
} from './credential-resolution.ts';
import { ScopedAuthStorage } from './scoped-storage.ts';
import { AuthValueResolver } from './value-resolver.ts';

export type { AuthScope, CredentialStatusEntry, ResolvedCredential };

export interface LayeredCredentialStoreOptions {
  readonly globalStorage?: AuthFileStorage;
  readonly projectStorage?: AuthFileStorage;
  readonly paths?: ScopePaths;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly envVarMap?: Readonly<Record<string, readonly string[]>>;
  readonly resolver?: AuthValueResolver;
  readonly defaultWriteScope?: DiskScope;
  readonly machineId?: string;
  readonly defaultProfile?: string;
  readonly providerProfiles?: Readonly<Record<string, string>>;
}

const assertNotAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) {
    throw new Error('Credential store operation aborted');
  }
};

const buildContext = (options: LayeredCredentialStoreOptions): AuthResolutionContext => ({
  ...(options.machineId !== undefined ? { machineId: options.machineId } : {}),
  ...(options.defaultProfile !== undefined ? { defaultProfile: options.defaultProfile } : {}),
  providerProfiles: options.providerProfiles ?? {},
});

const isCompositeKey = (parsed: ParsedAuthKey): boolean =>
  parsed.profile !== undefined || parsed.machineId !== undefined;

const buildDiskLayers = (
  options: LayeredCredentialStoreOptions,
  resolver: AuthValueResolver,
): ScopedAuthStorage =>
  new ScopedAuthStorage({
    ...(options.globalStorage !== undefined ? { globalStorage: options.globalStorage } : {}),
    ...(options.projectStorage !== undefined ? { projectStorage: options.projectStorage } : {}),
    ...(options.paths !== undefined ? { paths: options.paths } : {}),
    ...(options.defaultWriteScope !== undefined
      ? { defaultWriteScope: options.defaultWriteScope }
      : {}),
    resolver,
  });

export class LayeredCredentialStore implements CredentialStore {
  readonly #diskLayers: ScopedAuthStorage;
  readonly #env: Readonly<Record<string, string | undefined>>;
  readonly #envVarMap: Readonly<Record<string, readonly string[]>>;
  readonly #context: AuthResolutionContext;

  public constructor(options: LayeredCredentialStoreOptions = {}) {
    this.#env = options.env ?? {};
    this.#envVarMap = options.envVarMap ?? {};
    const resolver = options.resolver ?? new AuthValueResolver({ env: this.#env });
    this.#diskLayers = buildDiskLayers(options, resolver);
    this.#context = buildContext(options);
  }

  public async resolveWithProvenance(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<ResolvedCredential | undefined> {
    const signal = options?.signal;
    assertNotAborted(signal);
    const parsed = parseAuthKey(providerId);
    if (isCompositeKey(parsed)) {
      return this.#diskLayers.resolveKey(parsed, signal);
    }
    const scoped = await this.#resolveContextCandidates(parsed.providerId, signal);
    return (
      scoped ??
      resolveEnvCredential(parsed.providerId, this.#env, this.#envVarMap) ??
      (await this.#diskLayers.resolveKey(parsed, signal))
    );
  }

  public async read(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    return (await this.resolveWithProvenance(providerId, options))?.credential;
  }

  public async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    return selectContextCredentials(await this.listEntries(options), this.#context);
  }

  public async listEntries(
    options?: AuthOperationOptions,
  ): Promise<readonly CredentialStatusEntry[]> {
    assertNotAborted(options?.signal);
    const merged = new Map<string, CredentialStatusEntry>();
    for (const entry of await this.#diskLayers.listEntries()) {
      merged.set(entry.key, entry);
    }
    const storedBaseIds = [...merged.values()]
      .filter((entry) => entry.profile === undefined && entry.machineId === undefined)
      .map((entry) => entry.providerId);
    for (const entry of collectEnvStatusEntries(this.#env, this.#envVarMap, storedBaseIds)) {
      merged.set(entry.key, entry);
    }
    return [...merged.values()].sort((left, right) => left.key.localeCompare(right.key));
  }

  public async peekStored(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<
    { readonly scope: DiskScope; readonly key: string; readonly credential: Credential } | undefined
  > {
    assertNotAborted(options?.signal);
    const parsed = parseAuthKey(providerId);
    if (isCompositeKey(parsed)) {
      const found = await this.#diskLayers.locateKey(parsed);
      return found !== undefined ? { ...found, key: parsed.rawKey } : undefined;
    }
    const scoped = await this.#locateContextCandidate(parsed.providerId);
    if (scoped !== undefined) {
      return scoped;
    }
    if (resolveEnvCredential(parsed.providerId, this.#env, this.#envVarMap) !== undefined) {
      return undefined;
    }
    const base = await this.#diskLayers.locateKey(parsed);
    return base !== undefined ? { ...base, key: parsed.rawKey } : undefined;
  }

  public async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    assertNotAborted(options?.signal);
    const target = await this.peekStored(providerId, options);
    if (target !== undefined) {
      return this.#diskLayers.modify(target.key, fn, target.scope, options?.signal);
    }
    return this.#diskLayers.modify(providerId, fn, undefined, options?.signal);
  }

  public async delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    assertNotAborted(options?.signal);
    await this.#diskLayers.delete(providerId);
  }

  public toPiCredentialStore(): CredentialStore {
    return {
      read: (providerId, options) => this.read(providerId, options),
      list: (options) => this.list(options),
      modify: (providerId, fn, options) => this.modify(providerId, fn, options),
      delete: (providerId, options) => this.delete(providerId, options),
    };
  }

  async #resolveContextCandidates(
    providerId: string,
    signal: AbortSignal | undefined,
  ): Promise<ResolvedCredential | undefined> {
    for (const candidate of contextCandidateKeys(providerId, this.#context)) {
      const matched = await this.#diskLayers.resolveKey(candidate, signal);
      if (matched !== undefined) {
        return matched;
      }
    }
    return undefined;
  }

  async #locateContextCandidate(
    providerId: string,
  ): Promise<
    { readonly scope: DiskScope; readonly key: string; readonly credential: Credential } | undefined
  > {
    for (const candidate of contextCandidateKeys(providerId, this.#context)) {
      const matched = await this.#diskLayers.locateKey(candidate);
      if (matched !== undefined) {
        return { ...matched, key: candidate.rawKey };
      }
    }
    return undefined;
  }
}
