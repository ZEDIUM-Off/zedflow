import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  type ActorManifest,
  type DiskScope,
  JsonConfigLoader,
  parseActorManifest,
  type ScopePaths,
  type ToolReplayPolicy,
} from '@zf/config';
import { PackageManager } from '../packages/manager.ts';
import { discoverPackageManifests } from '../packages/manifest.ts';
import { fingerprintFile } from './fingerprint.ts';

export type DiscoveredActorScope = 'global' | 'project';

export interface DiscoveredActor {
  readonly id: string;
  readonly scope: DiscoveredActorScope;
  readonly description: string;
  readonly replay: ToolReplayPolicy;
  readonly tags: readonly string[];
  readonly packageSource?: string;
  readonly manifestPath: string;
  readonly entryPath: string;
  readonly fingerprint: string;
}

const RESERVED_PACKAGE_DIRS = new Set(['npm', 'git']);

const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const listActorDirs = async (dir: string): Promise<readonly string[]> => {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() && !RESERVED_PACKAGE_DIRS.has(entry.name))
      .map((entry) => join(dir, entry.name))
      .sort((left, right) => left.localeCompare(right));
  } catch (error: unknown) {
    if (isNotFound(error)) {
      return [];
    }
    throw error;
  }
};

const toDiskActor = async (
  manifest: ActorManifest,
  scope: DiskScope,
  manifestPath: string,
  packageSource?: string,
): Promise<DiscoveredActor> => {
  const entryPath = resolve(dirname(manifestPath), manifest.entry);
  const fingerprint = await fingerprintFile(manifestPath);
  return {
    id: manifest.id,
    scope,
    description: manifest.description,
    replay: manifest.replay,
    tags: manifest.tags,
    ...(packageSource !== undefined ? { packageSource } : {}),
    manifestPath,
    entryPath,
    fingerprint,
  };
};

export class ActorScanner {
  readonly #paths: ScopePaths;
  readonly #loader = new JsonConfigLoader();
  readonly #packages: PackageManager;

  public constructor(paths: ScopePaths) {
    this.#paths = paths;
    this.#packages = new PackageManager({ paths });
  }

  public async list(): Promise<readonly DiscoveredActor[]> {
    const byId = new Map<string, DiscoveredActor>();
    await this.#scanPackages('global', byId);
    await this.#scanScope('global', byId);
    await this.#scanPackages('project', byId);
    await this.#scanScope('project', byId);
    return [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
  }

  public async get(id: string): Promise<DiscoveredActor | undefined> {
    const actors = await this.list();
    return actors.find((actor) => actor.id === id);
  }

  async #scanScope(scope: DiskScope, target: Map<string, DiscoveredActor>): Promise<void> {
    for (const dir of await listActorDirs(this.#paths.actorsDir(scope))) {
      await this.#loadManifest(join(dir, 'actor.zf.json'), scope, target);
    }
  }

  async #scanPackages(scope: DiskScope, target: Map<string, DiscoveredActor>): Promise<void> {
    const roots = await this.#packages.resolvePackageRoots(scope);
    for (const root of roots) {
      const discovery = await discoverPackageManifests(root.rootDir, root.filter);
      for (const manifestPath of discovery.actorManifests) {
        await this.#loadManifest(manifestPath, scope, target, root.source);
      }
    }
  }

  async #loadManifest(
    manifestPath: string,
    scope: DiskScope,
    target: Map<string, DiscoveredActor>,
    packageSource?: string,
  ): Promise<void> {
    const raw = await this.#loader.readOptionalJson(manifestPath, scope);
    if (raw === undefined) {
      return;
    }
    const manifest = parseActorManifest(raw, { file: manifestPath, scope });
    target.set(manifest.id, await toDiskActor(manifest, scope, manifestPath, packageSource));
  }
}
