import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  type DiskScope,
  JsonConfigLoader,
  type MachineManifest,
  parseMachineManifest,
  type ScopePaths,
} from '@zf/config';
import { type BuiltinMachineDescriptor, listBuiltinMachines } from '@zf/machines';
import { fingerprintFile } from './fingerprint.ts';

export type MachineScope = 'builtin' | 'global' | 'project';

export interface DiscoveredMachine {
  readonly id: string;
  readonly version: string;
  readonly description: string;
  readonly scope: MachineScope;
  readonly tags: readonly string[];
  readonly source: string;
  readonly entryPath?: string;
  readonly manifestPath?: string;
  readonly fingerprint?: string;
  readonly manifest?: MachineManifest;
  readonly builtin?: BuiltinMachineDescriptor;
}

const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const listSubdirectories = async (dir: string): Promise<readonly string[]> => {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(dir, entry.name))
      .sort((left, right) => left.localeCompare(right));
  } catch (error: unknown) {
    if (isNotFound(error)) {
      return [];
    }
    throw error;
  }
};

const toBuiltinMachine = (entry: BuiltinMachineDescriptor): DiscoveredMachine => ({
  id: entry.id,
  version: entry.version,
  description: entry.description,
  scope: 'builtin',
  tags: entry.machinePackage.tags,
  source: entry.packageName,
  builtin: entry,
});

const toDiskMachine = async (
  manifest: MachineManifest,
  scope: DiskScope,
  manifestPath: string,
): Promise<DiscoveredMachine> => {
  const dir = dirname(manifestPath);
  const entryPath = resolve(dir, manifest.entry);
  const fingerprint = await fingerprintFile(manifestPath);
  return {
    id: manifest.id,
    version: manifest.version,
    description: manifest.description ?? '',
    scope,
    tags: manifest.tags ?? [],
    source: dir,
    entryPath,
    manifestPath,
    fingerprint,
    manifest,
  };
};

export class MachineCatalog {
  readonly #paths: ScopePaths;
  readonly #loader = new JsonConfigLoader();

  public constructor(paths: ScopePaths) {
    this.#paths = paths;
  }

  public async list(): Promise<readonly DiscoveredMachine[]> {
    const byId = new Map<string, DiscoveredMachine>();
    for (const builtin of listBuiltinMachines()) {
      byId.set(builtin.id, toBuiltinMachine(builtin));
    }
    await this.#scanScope('global', byId);
    await this.#scanScope('project', byId);
    return [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
  }

  public async get(id: string): Promise<DiscoveredMachine | undefined> {
    const machines = await this.list();
    return machines.find((entry) => entry.id === id);
  }

  async #scanScope(scope: DiskScope, target: Map<string, DiscoveredMachine>): Promise<void> {
    const dirs = await listSubdirectories(this.#paths.machinesDir(scope));
    for (const dir of dirs) {
      const manifestPath = join(dir, 'machine.zf.json');
      const raw = await this.#loader.readOptionalJson(manifestPath, scope);
      if (raw === undefined) {
        continue;
      }
      const manifest = parseMachineManifest(raw, { file: manifestPath, scope });
      target.set(manifest.id, await toDiskMachine(manifest, scope, manifestPath));
    }
  }
}
