import type { DiskScope, PackageCategory, ScopePaths } from '@zf/config';
import { createDefaultGitRunner, createDefaultPnpmRunner } from '../commands/context.ts';
import { PackageDiskInstaller } from './disk-installer.ts';
import {
  describePackageEntry,
  inferCategory,
  type InstalledPackageInfo,
  type PackageManagerOptions,
  type PackageRemoveResult,
  type PackageUpdateItem,
  pickStoredSource,
  type ResolvedPackageRoot,
  tryResolvePackageRoot,
} from './manager-types.ts';
import { discoverPackageManifests } from './manifest.ts';
import { type ConfiguredPackageEntry, PackageSettingsStore } from './settings-store.ts';
import {
  canonicalPackageKey,
  type ParsedPackageSource,
  parsePackageSource,
} from './source-parser.ts';

export type {
  InstalledPackageInfo,
  PackageManagerOptions,
  PackageRemoveResult,
  PackageUpdateItem,
  ResolvedPackageRoot,
};

const pickCategory = async (
  parsed: ParsedPackageSource,
  installedPath: string,
  explicit: PackageCategory | undefined,
  existing: PackageCategory | undefined,
): Promise<PackageCategory> => {
  if (explicit !== undefined) {
    return explicit;
  }
  if (existing !== undefined) {
    return existing;
  }
  return parsed.type === 'local'
    ? inferCategory(await discoverPackageManifests(installedPath))
    : 'machines';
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

  public async install(
    rawSource: string,
    scope: DiskScope,
    category?: PackageCategory,
  ): Promise<InstalledPackageInfo> {
    const parsed = parsePackageSource(rawSource);
    const existing = await this.#store.findMatch(scope, parsed.raw, category);
    const targetCat = category ?? existing?.category ?? 'machines';
    const installedPath = await this.#installer.install(parsed, scope, targetCat);
    const finalCat = await pickCategory(parsed, installedPath, category, existing?.category);
    const stored = pickStoredSource(parsed, scope, installedPath);
    await this.#store.upsert(scope, stored, canonicalPackageKey(parsed, this.#paths.cwd), finalCat);
    const entry = await this.#store.findMatch(scope, stored, finalCat);
    const fallback: ConfiguredPackageEntry = {
      category: finalCat,
      rawEntry: stored,
      source: stored,
    };
    return describePackageEntry(this.#installer, entry ?? fallback, scope);
  }

  public async remove(
    rawSource: string,
    scope: DiskScope,
    category?: PackageCategory,
  ): Promise<PackageRemoveResult> {
    const match = await this.#store.findMatch(scope, rawSource, category);
    if (match === undefined) {
      return { removed: false, source: rawSource, scope };
    }
    const parsed = parsePackageSource(match.source);
    const { installedPath } = await this.#installer.resolveInstalledPath(
      parsed,
      scope,
      match.category,
    );
    await this.#installer.remove(parsed, scope, match.category);
    await this.#store.remove(scope, match.source, match.category);
    return {
      removed: true,
      source: match.source,
      scope,
      category: match.category,
      type: parsed.type,
      installedPath,
    };
  }

  public async update(
    scope: DiskScope,
    filterSource?: string,
    category?: PackageCategory,
  ): Promise<readonly PackageUpdateItem[]> {
    const entries = await this.#selectEntriesForUpdate(scope, filterSource, category);
    const results: PackageUpdateItem[] = [];
    for (const entry of entries) {
      const parsed = parsePackageSource(entry.source);
      const status = await this.#installer.update(parsed, scope, entry.category);
      const { installedPath } = await this.#installer.resolveInstalledPath(
        parsed,
        scope,
        entry.category,
      );
      results.push({
        source: entry.source,
        category: entry.category,
        type: parsed.type,
        scope,
        status,
        installedPath,
      });
    }
    return results;
  }

  public async list(
    scopes: readonly DiskScope[],
    category?: PackageCategory,
  ): Promise<readonly InstalledPackageInfo[]> {
    const items: InstalledPackageInfo[] = [];
    for (const scope of scopes) {
      for (const entry of await this.#store.readEntries(scope, category)) {
        items.push(await describePackageEntry(this.#installer, entry, scope));
      }
    }
    return items;
  }

  public async resolvePackageRoots(scope: DiskScope): Promise<readonly ResolvedPackageRoot[]> {
    const roots: ResolvedPackageRoot[] = [];
    for (const entry of await this.#store.readEntries(scope)) {
      const resolved = await tryResolvePackageRoot(this.#installer, entry, scope);
      if (resolved !== undefined) {
        roots.push(resolved);
      }
    }
    return roots;
  }

  async #selectEntriesForUpdate(
    scope: DiskScope,
    filterSource?: string,
    category?: PackageCategory,
  ): Promise<readonly ConfiguredPackageEntry[]> {
    if (filterSource === undefined) {
      return this.#store.readEntries(scope, category);
    }
    const matched = await this.#store.findMatch(scope, filterSource, category);
    if (matched === undefined) {
      throw new Error(`Package "${filterSource}" is not configured in ${scope} scope`);
    }
    return [matched];
  }
}
