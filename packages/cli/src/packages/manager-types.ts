import { isAbsolute } from 'node:path';
import type { DiskScope, PackageCategory, ScopePaths } from '@zf/config';
import type { GitRunner, PnpmRunner } from '../commands/context.ts';
import type { PackageDiskInstaller } from './disk-installer.ts';
import {
  discoverPackageManifests,
  type PackageManifestDiscovery,
  type PackageManifestFilter,
} from './manifest.ts';
import type { ConfiguredPackageEntry } from './settings-store.ts';
import { type ParsedPackageSource, parsePackageSource } from './source-parser.ts';

export interface PackageManagerOptions {
  readonly paths: ScopePaths;
  readonly pnpmRunner?: PnpmRunner;
  readonly gitRunner?: GitRunner;
}

export interface InstalledPackageInfo {
  readonly source: string;
  readonly category: PackageCategory;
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
  readonly actorsCount: number;
}

export interface PackageRemoveResult {
  readonly removed: boolean;
  readonly source: string;
  readonly scope: DiskScope;
  readonly category?: PackageCategory;
  readonly type?: 'npm' | 'git' | 'local';
  readonly installedPath?: string;
}

export interface PackageUpdateItem {
  readonly source: string;
  readonly category: PackageCategory;
  readonly type: 'npm' | 'git' | 'local';
  readonly scope: DiskScope;
  readonly status: 'updated' | 'skipped';
  readonly installedPath: string;
}

export interface ResolvedPackageRoot {
  readonly source: string;
  readonly category: PackageCategory;
  readonly scope: DiskScope;
  readonly rootDir: string;
  readonly filter?: PackageManifestFilter;
}

const buildMetadataFields = (parsed: ParsedPackageSource): Partial<InstalledPackageInfo> => {
  if (parsed.type === 'npm') {
    return {
      pinned: parsed.pinned,
      name: parsed.name,
      ...(parsed.version !== undefined ? { version: parsed.version } : {}),
    };
  }
  if (parsed.type === 'git') {
    return {
      pinned: parsed.pinned,
      host: parsed.host,
      maintainer: parsed.maintainer,
      repo: parsed.repo,
      ...(parsed.ref !== undefined ? { ref: parsed.ref } : {}),
    };
  }
  return { pinned: false };
};

export const inferCategory = (discovery: PackageManifestDiscovery): PackageCategory => {
  const hasMachines = discovery.machineManifests.length > 0;
  const hasTools = discovery.toolManifests.length > 0;
  const hasActors = discovery.actorManifests.length > 0;
  if (!hasMachines && hasTools && !hasActors) {
    return 'tools';
  }
  if (!hasMachines && !hasTools && hasActors) {
    return 'actors';
  }
  return 'machines';
};

export const pickStoredSource = (
  parsed: ParsedPackageSource,
  scope: DiskScope,
  installedPath: string,
): string =>
  parsed.type === 'local' && scope === 'global' && !isAbsolute(parsed.path)
    ? installedPath
    : parsed.raw;

export const describePackageEntry = async (
  installer: PackageDiskInstaller,
  entry: ConfiguredPackageEntry,
  scope: DiskScope,
): Promise<InstalledPackageInfo> => {
  const parsed = parsePackageSource(entry.source);
  const { installedPath, installed } = await installer.resolveInstalledPath(
    parsed,
    scope,
    entry.category,
  );
  const discovery = installed
    ? await discoverPackageManifests(installedPath, entry.filter)
    : undefined;
  return {
    source: entry.source,
    category: entry.category,
    type: parsed.type,
    scope,
    installedPath,
    installed,
    pinned: false,
    ...buildMetadataFields(parsed),
    machinesCount: discovery?.machineManifests.length ?? 0,
    toolsCount: discovery?.toolManifests.length ?? 0,
    actorsCount: discovery?.actorManifests.length ?? 0,
  };
};

export const tryResolvePackageRoot = async (
  installer: PackageDiskInstaller,
  entry: ConfiguredPackageEntry,
  scope: DiskScope,
): Promise<ResolvedPackageRoot | undefined> => {
  try {
    const parsed = parsePackageSource(entry.source);
    const { installedPath, installed } = await installer.resolveInstalledPath(
      parsed,
      scope,
      entry.category,
    );
    if (!installed) {
      return undefined;
    }
    return {
      source: entry.source,
      category: entry.category,
      scope,
      rootDir: installedPath,
      ...(entry.filter !== undefined ? { filter: entry.filter } : {}),
    };
  } catch {
    return undefined;
  }
};
