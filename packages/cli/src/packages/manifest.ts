import type { Dirent, Stats } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import {
  applyManifestFilter,
  assertContainedPath,
  type PackageManifestFilter,
} from './manifest-filter.ts';

export type { PackageManifestFilter };

export interface PackageManifestDiscovery {
  readonly packageRoot: string;
  readonly packageName?: string;
  readonly machineManifests: readonly string[];
  readonly toolManifests: readonly string[];
}

interface ParsedPackageJson {
  readonly packageName?: string;
  readonly machines?: readonly string[];
  readonly tools?: readonly string[];
}

const RESERVED_ZF_JSON_NAMES = new Set(['machine.zf.json', 'settings.zf.json']);
const MACHINE_GLOB_SUFFIXES = ['/*/machine.zf.json', '/*'] as const;
const TOOL_GLOB_SUFFIXES = ['/*/tool.zf.json', '/*.zf.json', '/*'] as const;

const packageJsonSchema = z.object({
  name: z.string().min(1).optional(),
  zedflow: z
    .object({
      machines: z.array(z.string().min(1)).optional(),
      tools: z.array(z.string().min(1)).optional(),
    })
    .optional(),
});

const isNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const statSafe = async (target: string): Promise<Stats | undefined> => {
  try {
    return await stat(target);
  } catch (error: unknown) {
    if (isNotFoundError(error)) {
      return undefined;
    }
    throw error;
  }
};

const readDirSafe = async (dir: string): Promise<readonly Dirent[]> => {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error: unknown) {
    if (isNotFoundError(error)) {
      return [];
    }
    throw error;
  }
};

const stripGlobBase = (entry: string, suffixes: readonly string[]): string | undefined => {
  const matched = suffixes.find((suffix) => entry.endsWith(suffix));
  if (matched === undefined) {
    return undefined;
  }
  return entry.slice(0, -matched.length) || '.';
};

const extractZedflowConfig = (raw: unknown): ParsedPackageJson => {
  const parsed = packageJsonSchema.safeParse(raw);
  if (!parsed.success) {
    return {};
  }
  const { name, zedflow } = parsed.data;
  return {
    ...(name !== undefined ? { packageName: name } : {}),
    ...(zedflow?.machines !== undefined ? { machines: zedflow.machines } : {}),
    ...(zedflow?.tools !== undefined ? { tools: zedflow.tools } : {}),
  };
};

class PackageManifestDiscoverer {
  readonly #root: string;

  public constructor(packageRoot: string) {
    this.#root = resolve(packageRoot);
  }

  public async discover(filter?: PackageManifestFilter): Promise<PackageManifestDiscovery> {
    const pkg = await this.#readPackageJson();
    const rawMachines =
      pkg.machines !== undefined
        ? await this.#collectDeclared(pkg.machines, 'machine')
        : await this.#discoverConventionMachines();
    const rawTools =
      pkg.tools !== undefined
        ? await this.#collectDeclared(pkg.tools, 'tool')
        : await this.#discoverConventionTools();
    return {
      packageRoot: this.#root,
      ...(pkg.packageName !== undefined ? { packageName: pkg.packageName } : {}),
      machineManifests: applyManifestFilter(this.#root, rawMachines, filter?.machines),
      toolManifests: applyManifestFilter(this.#root, rawTools, filter?.tools),
    };
  }

  async #readPackageJson(): Promise<ParsedPackageJson> {
    try {
      const text = await readFile(join(this.#root, 'package.json'), 'utf8');
      return extractZedflowConfig(JSON.parse(text));
    } catch (error: unknown) {
      if (isNotFoundError(error)) {
        return {};
      }
      throw error;
    }
  }

  async #collectDeclared(
    entries: readonly string[],
    kind: 'machine' | 'tool',
  ): Promise<readonly string[]> {
    const found: string[] = [];
    for (const entry of entries) {
      const items =
        kind === 'machine'
          ? await this.#resolveMachineEntry(entry)
          : await this.#resolveToolEntry(entry);
      found.push(...items);
    }
    return found;
  }

  async #discoverConventionMachines(): Promise<readonly string[]> {
    const rootManifest = join(this.#root, 'machine.zf.json');
    const rootHit = (await statSafe(rootManifest))?.isFile() ? [rootManifest] : [];
    return [...rootHit, ...(await this.#scanMachineSubdirs(join(this.#root, 'machines')))];
  }

  async #discoverConventionTools(): Promise<readonly string[]> {
    const rootManifest = join(this.#root, 'tool.zf.json');
    const rootHit = (await statSafe(rootManifest))?.isFile() ? [rootManifest] : [];
    return [...rootHit, ...(await this.#scanToolDirectory(join(this.#root, 'tools')))];
  }

  async #resolveMachineEntry(entry: string): Promise<readonly string[]> {
    const globBase = stripGlobBase(entry, MACHINE_GLOB_SUFFIXES);
    if (globBase !== undefined) {
      return this.#scanMachineSubdirs(assertContainedPath(this.#root, globBase));
    }
    const target = assertContainedPath(this.#root, entry);
    const info = await statSafe(target);
    if (info?.isFile()) {
      return [target];
    }
    if (!info?.isDirectory()) {
      return [];
    }
    const direct = join(target, 'machine.zf.json');
    return (await statSafe(direct))?.isFile() ? [direct] : [];
  }

  async #resolveToolEntry(entry: string): Promise<readonly string[]> {
    const globBase = stripGlobBase(entry, TOOL_GLOB_SUFFIXES);
    if (globBase !== undefined) {
      return this.#scanToolDirectory(assertContainedPath(this.#root, globBase));
    }
    const target = assertContainedPath(this.#root, entry);
    const info = await statSafe(target);
    if (info?.isFile()) {
      return [target];
    }
    return info?.isDirectory() ? this.#scanToolDirectory(target) : [];
  }

  async #scanMachineSubdirs(dir: string): Promise<readonly string[]> {
    const found: string[] = [];
    for (const entry of await readDirSafe(dir)) {
      if (!entry.isDirectory()) {
        continue;
      }
      const manifestPath = join(dir, entry.name, 'machine.zf.json');
      if ((await statSafe(manifestPath))?.isFile()) {
        found.push(manifestPath);
      }
    }
    return found;
  }

  async #scanToolDirectory(dir: string): Promise<readonly string[]> {
    const found: string[] = [];
    for (const entry of await readDirSafe(dir)) {
      if (entry.isDirectory()) {
        const manifestPath = join(dir, entry.name, 'tool.zf.json');
        if ((await statSafe(manifestPath))?.isFile()) {
          found.push(manifestPath);
        }
      } else if (
        entry.isFile() &&
        entry.name.endsWith('.zf.json') &&
        !RESERVED_ZF_JSON_NAMES.has(entry.name)
      ) {
        found.push(join(dir, entry.name));
      }
    }
    return found;
  }
}

export const discoverPackageManifests = async (
  packageRoot: string,
  filter?: PackageManifestFilter,
): Promise<PackageManifestDiscovery> => new PackageManifestDiscoverer(packageRoot).discover(filter);
