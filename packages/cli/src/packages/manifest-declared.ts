import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { readDirSafe, RESERVED_ZF_JSON_NAMES, statSafe } from './manifest-deps.ts';
import { assertContainedPath } from './manifest-filter.ts';

export interface ParsedPackageJson {
  readonly packageName?: string | undefined;
  readonly machines?: readonly string[] | undefined;
  readonly tools?: readonly string[] | undefined;
  readonly actors?: readonly string[] | undefined;
  readonly dependencyNames: readonly string[];
}

const MACHINE_GLOB_SUFFIXES = ['/*/machine.zf.json', '/*'] as const;
const TOOL_GLOB_SUFFIXES = ['/*/tool.zf.json', '/*.zf.json', '/*'] as const;
const ACTOR_GLOB_SUFFIXES = ['/*/actor.zf.json', '/*'] as const;

const packageJsonSchema = z.object({
  name: z.string().min(1).optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  zedflow: z
    .object({
      machines: z.array(z.string().min(1)).optional(),
      tools: z.array(z.string().min(1)).optional(),
      actors: z.array(z.string().min(1)).optional(),
    })
    .optional(),
});

const stripGlobBase = (entry: string, suffixes: readonly string[]): string | undefined => {
  const matched = suffixes.find((suffix) => entry.endsWith(suffix));
  return matched !== undefined ? entry.slice(0, -matched.length) || '.' : undefined;
};

const readJsonOptional = async (file: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

export const readPackageZedflowConfig = async (pkgRoot: string): Promise<ParsedPackageJson> => {
  const raw = await readJsonOptional(join(pkgRoot, 'package.json'));
  const parsed = packageJsonSchema.safeParse(raw);
  if (!parsed.success) {
    return { dependencyNames: [] };
  }
  const { name, dependencies, zedflow } = parsed.data;
  return {
    packageName: name,
    machines: zedflow?.machines,
    tools: zedflow?.tools,
    actors: zedflow?.actors,
    dependencyNames: Object.keys(dependencies ?? {}),
  };
};

const scanNamedManifestSubdirs = async (
  dir: string,
  fileName: 'machine.zf.json' | 'actor.zf.json',
): Promise<readonly string[]> => {
  const found: string[] = [];
  for (const entry of await readDirSafe(dir)) {
    if (!entry.isDirectory()) {
      continue;
    }
    const manifestPath = join(dir, entry.name, fileName);
    if ((await statSafe(manifestPath))?.isFile()) {
      found.push(manifestPath);
    }
  }
  return found;
};

const scanToolDirectory = async (dir: string): Promise<readonly string[]> => {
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
};

const resolveToolEntry = async (pkgRoot: string, entry: string): Promise<readonly string[]> => {
  const globBase = stripGlobBase(entry, TOOL_GLOB_SUFFIXES);
  if (globBase !== undefined) {
    return scanToolDirectory(assertContainedPath(pkgRoot, globBase));
  }
  const target = assertContainedPath(pkgRoot, entry);
  const info = await statSafe(target);
  return info?.isFile() ? [target] : info?.isDirectory() ? scanToolDirectory(target) : [];
};

const NAMED_SPECS = {
  machine: { file: 'machine.zf.json', globs: MACHINE_GLOB_SUFFIXES },
  actor: { file: 'actor.zf.json', globs: ACTOR_GLOB_SUFFIXES },
} as const;

const resolveNamedEntry = async (
  pkgRoot: string,
  entry: string,
  kind: 'machine' | 'actor',
): Promise<readonly string[]> => {
  const spec = NAMED_SPECS[kind];
  const globBase = stripGlobBase(entry, spec.globs);
  if (globBase !== undefined) {
    return scanNamedManifestSubdirs(assertContainedPath(pkgRoot, globBase), spec.file);
  }
  const target = assertContainedPath(pkgRoot, entry);
  const info = await statSafe(target);
  if (info?.isFile()) {
    return [target];
  }
  const direct = join(target, spec.file);
  return info?.isDirectory() && (await statSafe(direct))?.isFile() ? [direct] : [];
};

export const resolveDeclaredEntries = async (
  pkgRoot: string,
  entries: readonly string[],
  kind: 'machine' | 'tool' | 'actor',
): Promise<readonly string[]> => {
  const found: string[] = [];
  for (const entry of entries) {
    const items =
      kind === 'tool'
        ? await resolveToolEntry(pkgRoot, entry)
        : await resolveNamedEntry(pkgRoot, entry, kind);
    found.push(...items);
  }
  return found;
};
