import {
  AtomicConfigWriter,
  type DiskScope,
  JsonConfigLoader,
  type PackageSource,
  parseSettingsFile,
  type ScopePaths,
  type SettingsFile,
} from '@zf/config';
import type { PackageManifestFilter } from './manifest-filter.ts';
import { canonicalPackageKey, parsePackageSource } from './source-parser.ts';

export interface ConfiguredPackageEntry {
  readonly rawEntry: PackageSource;
  readonly source: string;
  readonly filter?: PackageManifestFilter;
}

export const getPackageEntrySource = (entry: PackageSource): string =>
  typeof entry === 'string' ? entry : entry.source;

export const getPackageEntryFilter = (entry: PackageSource): PackageManifestFilter | undefined => {
  if (typeof entry === 'string') {
    return undefined;
  }
  if (entry.machines === undefined && entry.tools === undefined) {
    return undefined;
  }
  return {
    ...(entry.machines !== undefined ? { machines: entry.machines } : {}),
    ...(entry.tools !== undefined ? { tools: entry.tools } : {}),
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

  public async readEntries(scope: DiskScope): Promise<readonly ConfiguredPackageEntry[]> {
    const settings = await this.#readSettings(scope);
    const items = settings.packages ?? [];
    return items.map((rawEntry) => {
      const filter = getPackageEntryFilter(rawEntry);
      return {
        rawEntry,
        source: getPackageEntrySource(rawEntry),
        ...(filter !== undefined ? { filter } : {}),
      };
    });
  }

  public async findMatch(
    scope: DiskScope,
    rawSource: string,
  ): Promise<ConfiguredPackageEntry | undefined> {
    const entries = await this.readEntries(scope);
    const baseDir = this.baseDirForScope(scope);
    const targetKey = tryCanonicalKey(rawSource, this.#paths.cwd);
    return entries.find((entry) => {
      if (entry.source === rawSource) {
        return true;
      }
      if (targetKey === undefined) {
        return false;
      }
      return tryCanonicalKey(entry.source, baseDir) === targetKey;
    });
  }

  public async upsert(scope: DiskScope, storedSource: string, targetKey: string): Promise<void> {
    const settings = await this.#readSettings(scope);
    const baseDir = this.baseDirForScope(scope);
    const current = [...(settings.packages ?? [])];
    const index = current.findIndex((entry) => {
      const src = getPackageEntrySource(entry);
      return src === storedSource || tryCanonicalKey(src, baseDir) === targetKey;
    });
    if (index === -1) {
      current.push(storedSource);
    } else {
      const existing = current[index];
      current[index] =
        existing !== undefined ? replaceEntrySource(existing, storedSource) : storedSource;
    }
    await this.#writeSettings(scope, { ...settings, packages: current });
  }

  public async remove(scope: DiskScope, rawSource: string): Promise<PackageSource | undefined> {
    const settings = await this.#readSettings(scope);
    const baseDir = this.baseDirForScope(scope);
    const targetKey = tryCanonicalKey(rawSource, this.#paths.cwd);
    const current = [...(settings.packages ?? [])];
    const index = current.findIndex((entry) => {
      const src = getPackageEntrySource(entry);
      return (
        src === rawSource ||
        (targetKey !== undefined && tryCanonicalKey(src, baseDir) === targetKey)
      );
    });
    if (index === -1) {
      return undefined;
    }
    const [removed] = current.splice(index, 1);
    const nextSettings: SettingsFile =
      current.length > 0 ? { ...settings, packages: current } : this.#withoutPackages(settings);
    await this.#writeSettings(scope, nextSettings);
    return removed;
  }

  async #readSettings(scope: DiskScope): Promise<SettingsFile> {
    const file = this.#paths.settingsFile(scope);
    const raw = await this.#loader.readOptionalJson(file, scope);
    if (raw === undefined) {
      return {};
    }
    return parseSettingsFile(raw, { file, scope });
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
