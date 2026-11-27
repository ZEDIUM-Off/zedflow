import { isAbsolute } from 'node:path';
import type { DiskScope, ScopePaths } from '@zf/config';
import {
  createDefaultGitRunner,
  createDefaultPnpmRunner,
  type GitRunner,
  type PnpmRunner,
} from '../commands/context.ts';
import { PackageDiskInstaller } from './disk-installer.ts';
import { discoverPackageManifests, type PackageManifestFilter } from './manifest.ts';
import { type ConfiguredPackageEntry, PackageSettingsStore } from './settings-store.ts';
import {
  canonicalPackageKey,
  type ParsedPackageSource,
  parsePackageSource,
} from './source-parser.ts';

export interface PackageManagerOptions {
  readonly paths: ScopePaths;
  readonly pnpmRunner?: PnpmRunner;
  readonly gitRunner?: GitRunner;
}

export interface InstalledPackageInfo {
  readonly source: string;
  readonly type: 'npm' | 'git' | 'local';
  readonly scope: DiskScope;
  readonly installedPath: string;
  readonly installed: boolean;
  readonly pinned: boolean;
  readonly name?: string;
  readonly version?: string;
  readonly host?: string;
  readonly maintainer?: string;
  readonly repo?: string;
  readonly ref?: string;
  readonly machinesCount: number;
  readonly toolsCount: number;
}

export interface PackageRemoveResult {
  readonly removed: boolean;
  readonly source: string;
  readonly scope: DiskScope;
  readonly type?: 'npm' | 'git' | 'local';
  readonly installedPath?: string;
}

export interface PackageUpdateItem {
  readonly source: string;
  readonly type: 'npm' | 'git' | 'local';
  readonly scope: DiskScope;
  readonly status: 'updated' | 'skipped';
  readonly installedPath: string;
}

export interface ResolvedPackageRoot {
  readonly source: string;
  readonly scope: DiskScope;
  readonly rootDir: string;
  readonly filter?: PackageManifestFilter;
}

const buildMetadataFields = (parsed: ParsedPackageSource): Partial<InstalledPackageInfo> => {
  if (parsed.type === 'npm') {
    const version = parsed.version !== undefined ? { version: parsed.version } : {};
    return { pinned: parsed.pinned, name: parsed.name, ...version };
  }
  if (parsed.type === 'git') {
    const ref = parsed.ref !== undefined ? { ref: parsed.ref } : {};
    return {
      pinned: parsed.pinned,
      host: parsed.host,
      maintainer: parsed.maintainer,
      repo: parsed.repo,
      ...ref,
    };
  }
  return { pinned: false };
};

export class PackageManager {
  readonly #paths: ScopePaths;
  readonly #store: PackageSettingsStore;
  readonly #installer: PackageDiskInstaller;

  public constructor(options: PackageManagerOptions) {
    this.#paths = options.paths;
    this.#store = new PackageSettingsStore(options.paths);
    this.#installer = new PackageDiskInstaller({
      paths: options.paths,
      pnpmRunner: options.pnpmRunner ?? createDefaultPnpmRunner(),
      gitRunner: options.gitRunner ?? createDefaultGitRunner(),
    });
  }

  public async install(rawSource: string, scope: DiskScope): Promise<InstalledPackageInfo> {
    const parsed = parsePackageSource(rawSource);
    const installedPath = await this.#installer.install(parsed, scope);
    const useAbs = parsed.type === 'local' && scope === 'global' && !isAbsolute(parsed.path);
    const storedSource = useAbs ? installedPath : parsed.raw;
    await this.#store.upsert(scope, storedSource, canonicalPackageKey(parsed, this.#paths.cwd));
    const entry = await this.#store.findMatch(scope, storedSource);
    return this.#describeEntry(entry ?? { rawEntry: storedSource, source: storedSource }, scope);
  }

  public async remove(rawSource: string, scope: DiskScope): Promise<PackageRemoveResult> {
    const match = await this.#store.findMatch(scope, rawSource);
    if (match === undefined) {
      return { removed: false, source: rawSource, scope };
    }
    const parsed = parsePackageSource(match.source);
    const { installedPath } = await this.#installer.resolveInstalledPath(parsed, scope);
    await this.#installer.remove(parsed, scope);
    await this.#store.remove(scope, match.source);
    return { removed: true, source: match.source, scope, type: parsed.type, installedPath };
  }

  public async update(
    scope: DiskScope,
    filterSource?: string,
  ): Promise<readonly PackageUpdateItem[]> {
    const entries = await this.#selectEntriesForUpdate(scope, filterSource);
    const results: PackageUpdateItem[] = [];
    for (const entry of entries) {
      const parsed = parsePackageSource(entry.source);
      const status = await this.#installer.update(parsed, scope);
      const { installedPath } = await this.#installer.resolveInstalledPath(parsed, scope);
      results.push({ source: entry.source, type: parsed.type, scope, status, installedPath });
    }
    return results;
  }

  public async list(scopes: readonly DiskScope[]): Promise<readonly InstalledPackageInfo[]> {
    const items: InstalledPackageInfo[] = [];
    for (const scope of scopes) {
      for (const entry of await this.#store.readEntries(scope)) {
        items.push(await this.#describeEntry(entry, scope));
      }
    }
    return items;
  }

  public async resolvePackageRoots(scope: DiskScope): Promise<readonly ResolvedPackageRoot[]> {
    const roots: ResolvedPackageRoot[] = [];
    for (const entry of await this.#store.readEntries(scope)) {
      const resolved = await this.#tryResolveRoot(entry, scope);
      if (resolved !== undefined) {
        roots.push(resolved);
      }
    }
    return roots;
  }

  async #selectEntriesForUpdate(
    scope: DiskScope,
    filterSource?: string,
  ): Promise<readonly ConfiguredPackageEntry[]> {
    if (filterSource === undefined) {
      return this.#store.readEntries(scope);
    }
    const matched = await this.#store.findMatch(scope, filterSource);
    if (matched === undefined) {
      throw new Error(`Package "${filterSource}" is not configured in ${scope} scope`);
    }
    return [matched];
  }

  async #describeEntry(
    entry: ConfiguredPackageEntry,
    scope: DiskScope,
  ): Promise<InstalledPackageInfo> {
    const parsed = parsePackageSource(entry.source);
    const { installedPath, installed } = await this.#installer.resolveInstalledPath(parsed, scope);
    const discovery = installed
      ? await discoverPackageManifests(installedPath, entry.filter)
      : undefined;
    return {
      source: entry.source,
      type: parsed.type,
      scope,
      installedPath,
      installed,
      pinned: false,
      ...buildMetadataFields(parsed),
      machinesCount: discovery?.machineManifests.length ?? 0,
      toolsCount: discovery?.toolManifests.length ?? 0,
    };
  }

  async #tryResolveRoot(
    entry: ConfiguredPackageEntry,
    scope: DiskScope,
  ): Promise<ResolvedPackageRoot | undefined> {
    try {
      const parsed = parsePackageSource(entry.source);
      const { installedPath, installed } = await this.#installer.resolveInstalledPath(
        parsed,
        scope,
      );
      return installed
        ? {
            source: entry.source,
            scope,
            rootDir: installedPath,
            ...(entry.filter !== undefined ? { filter: entry.filter } : {}),
          }
        : undefined;
    } catch {
      return undefined;
    }
  }
}
