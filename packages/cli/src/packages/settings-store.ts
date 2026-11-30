import {
  AtomicConfigWriter,
  type CategorizedPackages,
  type DiskScope,
  JsonConfigLoader,
  PACKAGE_CATEGORIES,
  type PackageCategory,
  type PackagesConfig,
  type PackageSource,
  parseSettingsFile,
  type ScopePaths,
  type SettingsFile,
} from '@zf/config';
import type { PackageManifestFilter } from './manifest-filter.ts';
import { canonicalPackageKey, parsePackageSource } from './source-parser.ts';

export interface ConfiguredPackageEntry {
  readonly category: PackageCategory;
  readonly rawEntry: PackageSource;
  readonly source: string;
  readonly filter?: PackageManifestFilter;
}

type MutableCategoryMap = Record<PackageCategory, PackageSource[]>;

export const getPackageEntrySource = (entry: PackageSource): string =>
  typeof entry === 'string' ? entry : entry.source;

export const getPackageEntryFilter = (entry: PackageSource): PackageManifestFilter | undefined => {
  if (typeof entry === 'string') {
    return undefined;
  }
  if (entry.machines === undefined && entry.tools === undefined && entry.actors === undefined) {
    return undefined;
  }
  return {
    ...(entry.machines !== undefined ? { machines: entry.machines } : {}),
    ...(entry.tools !== undefined ? { tools: entry.tools } : {}),
    ...(entry.actors !== undefined ? { actors: entry.actors } : {}),
  };
};

const replaceEntrySource = (entry: PackageSource, nextSource: string): PackageSource =>
  typeof entry === 'string' ? nextSource : { ...entry, source: nextSource };

const tryCanonicalKey = (source: string, baseDir: string): string | undefined => {
  try {
    return canonicalPackageKey(parsePackageSource(source), baseDir);
  } catch {
    return undefined;
  }
};

const normalizePackagesMap = (raw: PackagesConfig | undefined): MutableCategoryMap => {
  if (raw === undefined) {
    return { machines: [], tools: [], actors: [] };
  }
  if (Array.isArray(raw)) {
    return { machines: [...raw], tools: [], actors: [] };
  }
  return {
    machines: [...(raw.machines ?? [])],
    tools: [...(raw.tools ?? [])],
    actors: [...(raw.actors ?? [])],
  };
};

const serializePackagesMap = (map: MutableCategoryMap): CategorizedPackages | undefined => {
  const result: Partial<MutableCategoryMap> = {};
  for (const cat of PACKAGE_CATEGORIES) {
    if (map[cat].length > 0) {
      result[cat] = map[cat];
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
};

const toConfiguredEntry = (
  category: PackageCategory,
  rawEntry: PackageSource,
): ConfiguredPackageEntry => {
  const filter = getPackageEntryFilter(rawEntry);
  return {
    category,
    rawEntry,
    source: getPackageEntrySource(rawEntry),
    ...(filter !== undefined ? { filter } : {}),
  };
};

export class PackageSettingsStore {
  readonly #paths: ScopePaths;
  readonly #loader = new JsonConfigLoader();
  readonly #writer = new AtomicConfigWriter();

  public constructor(paths: ScopePaths) {
    this.#paths = paths;
  }

  public baseDirForScope(scope: DiskScope): string {
    return scope === 'project' ? this.#paths.cwd : this.#paths.rootDir(scope);
  }

  public async readEntries(
    scope: DiskScope,
    category?: PackageCategory,
  ): Promise<readonly ConfiguredPackageEntry[]> {
    const settings = await this.#readSettings(scope);
    const map = normalizePackagesMap(settings.packages);
    const categories = category !== undefined ? [category] : PACKAGE_CATEGORIES;
    return categories.flatMap((cat) => map[cat].map((raw) => toConfiguredEntry(cat, raw)));
  }

  public async findMatch(
    scope: DiskScope,
    rawSource: string,
    category?: PackageCategory,
  ): Promise<ConfiguredPackageEntry | undefined> {
    const entries = await this.readEntries(scope, category);
    const baseDir = this.baseDirForScope(scope);
    const targetKey = tryCanonicalKey(rawSource, this.#paths.cwd);
    return entries.find(
      (entry) =>
        entry.source === rawSource ||
        (targetKey !== undefined && tryCanonicalKey(entry.source, baseDir) === targetKey),
    );
  }

  public async upsert(
    scope: DiskScope,
    storedSource: string,
    targetKey: string,
    category: PackageCategory = 'machines',
  ): Promise<void> {
    const settings = await this.#readSettings(scope);
    const baseDir = this.baseDirForScope(scope);
    const map = normalizePackagesMap(settings.packages);
    const list = map[category];
    const index = list.findIndex((entry) => {
      const src = getPackageEntrySource(entry);
      return src === storedSource || tryCanonicalKey(src, baseDir) === targetKey;
    });
    if (index === -1) {
      list.push(storedSource);
    } else {
      const existing = list[index];
      list[index] =
        existing !== undefined ? replaceEntrySource(existing, storedSource) : storedSource;
    }
    const serialized = serializePackagesMap(map);
    await this.#writeSettings(
      scope,
      serialized !== undefined ? { ...settings, packages: serialized } : settings,
    );
  }

  public async remove(
    scope: DiskScope,
    rawSource: string,
    category?: PackageCategory,
  ): Promise<ConfiguredPackageEntry | undefined> {
    const settings = await this.#readSettings(scope);
    const map = normalizePackagesMap(settings.packages);
    const hit = this.#removeFromMap(map, scope, rawSource, category);
    if (hit === undefined) {
      return undefined;
    }
    const serialized = serializePackagesMap(map);
    const nextSettings: SettingsFile =
      serialized !== undefined
        ? { ...settings, packages: serialized }
        : this.#withoutPackages(settings);
    await this.#writeSettings(scope, nextSettings);
    return hit;
  }

  #removeFromMap(
    map: MutableCategoryMap,
    scope: DiskScope,
    rawSource: string,
    category?: PackageCategory,
  ): ConfiguredPackageEntry | undefined {
    const baseDir = this.baseDirForScope(scope);
    const targetKey = tryCanonicalKey(rawSource, this.#paths.cwd);
    const categories = category !== undefined ? [category] : PACKAGE_CATEGORIES;
    for (const cat of categories) {
      const index = map[cat].findIndex((entry) => {
        const src = getPackageEntrySource(entry);
        return (
          src === rawSource ||
          (targetKey !== undefined && tryCanonicalKey(src, baseDir) === targetKey)
        );
      });
      if (index !== -1) {
        const [removed] = map[cat].splice(index, 1);
        return removed !== undefined ? toConfiguredEntry(cat, removed) : undefined;
      }
    }
    return undefined;
  }

  async #readSettings(scope: DiskScope): Promise<SettingsFile> {
    const file = this.#paths.settingsFile(scope);
    const raw = await this.#loader.readOptionalJson(file, scope);
    return raw === undefined ? {} : parseSettingsFile(raw, { file, scope });
  }

  async #writeSettings(scope: DiskScope, settings: SettingsFile): Promise<void> {
    const file = this.#paths.settingsFile(scope);
    const validated = parseSettingsFile(settings, { file, scope });
    await this.#writer.writeJson(file, validated);
  }

  #withoutPackages(settings: SettingsFile): SettingsFile {
    const { packages: _removed, ...rest } = settings;
    return rest;
  }
}
