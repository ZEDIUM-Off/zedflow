import { resolve } from 'node:path';
import {
  type ParsedPackageJson,
  readPackageZedflowConfig,
  resolveDeclaredEntries,
} from './manifest-declared.ts';
import {
  realPathSafe,
  resolveZedflowDependencyDirs,
  walkConventionManifests,
} from './manifest-deps.ts';
import { applyManifestFilter, type PackageManifestFilter } from './manifest-filter.ts';

export type { PackageManifestFilter };

export interface PackageManifestDiscovery {
  readonly packageRoot: string;
  readonly packageName?: string;
  readonly machineManifests: readonly string[];
  readonly toolManifests: readonly string[];
  readonly actorManifests: readonly string[];
}

interface RawManifestSets {
  readonly packageName?: string;
  readonly machines: string[];
  readonly tools: string[];
  readonly actors: string[];
}

const MAX_DEP_DEPTH = 4;

const mergeManifestSets = (target: RawManifestSets, source: RawManifestSets): void => {
  target.machines.push(...source.machines);
  target.tools.push(...source.tools);
  target.actors.push(...source.actors);
};

class PackageManifestDiscoverer {
  readonly #root: string;

  public constructor(packageRoot: string) {
    this.#root = resolve(packageRoot);
  }

  public async discover(filter?: PackageManifestFilter): Promise<PackageManifestDiscovery> {
    const raw = await this.#collectWithDeps(this.#root, new Set(), 0);
    return {
      packageRoot: this.#root,
      ...(raw.packageName !== undefined ? { packageName: raw.packageName } : {}),
      machineManifests: applyManifestFilter(this.#root, raw.machines, filter?.machines),
      toolManifests: applyManifestFilter(this.#root, raw.tools, filter?.tools),
      actorManifests: applyManifestFilter(this.#root, raw.actors, filter?.actors),
    };
  }

  async #collectWithDeps(
    pkgRoot: string,
    visited: Set<string>,
    depth: number,
  ): Promise<RawManifestSets> {
    const canonical = await realPathSafe(pkgRoot);
    if (visited.has(canonical) || depth > MAX_DEP_DEPTH) {
      return { machines: [], tools: [], actors: [] };
    }
    visited.add(canonical);
    const pkg = await readPackageZedflowConfig(pkgRoot);
    const own = await this.#collectOwn(pkgRoot, pkg);
    for (const depDir of await resolveZedflowDependencyDirs(pkgRoot, pkg.dependencyNames)) {
      mergeManifestSets(own, await this.#collectWithDeps(depDir, visited, depth + 1));
    }
    return own;
  }

  async #collectOwn(pkgRoot: string, pkg: ParsedPackageJson): Promise<RawManifestSets> {
    const needsWalk =
      pkg.machines === undefined || pkg.tools === undefined || pkg.actors === undefined;
    const walked = needsWalk
      ? await walkConventionManifests(pkgRoot)
      : { machines: [], tools: [], actors: [] };
    const machines =
      pkg.machines !== undefined
        ? await resolveDeclaredEntries(pkgRoot, pkg.machines, 'machine')
        : walked.machines;
    const tools =
      pkg.tools !== undefined
        ? await resolveDeclaredEntries(pkgRoot, pkg.tools, 'tool')
        : walked.tools;
    const actors =
      pkg.actors !== undefined
        ? await resolveDeclaredEntries(pkgRoot, pkg.actors, 'actor')
        : walked.actors;
    return {
      ...(pkg.packageName !== undefined ? { packageName: pkg.packageName } : {}),
      machines: [...machines],
      tools: [...tools],
      actors: [...actors],
    };
  }
}

export const discoverPackageManifests = async (
  packageRoot: string,
  filter?: PackageManifestFilter,
): Promise<PackageManifestDiscovery> => new PackageManifestDiscoverer(packageRoot).discover(filter);
