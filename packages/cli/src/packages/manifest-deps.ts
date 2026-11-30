import type { Dirent, Stats } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export interface ConventionManifestBuckets {
  readonly machines: string[];
  readonly tools: string[];
  readonly actors: string[];
}

export const RESERVED_ZF_JSON_NAMES = new Set([
  'machine.zf.json',
  'actor.zf.json',
  'settings.zf.json',
]);

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.zedflow']);
const MAX_WALK_DEPTH = 6;
const MAX_PARENT_HOPS = 6;

export const statSafe = async (target: string): Promise<Stats | undefined> => {
  try {
    return await stat(target);
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

export const readDirSafe = async (dir: string): Promise<readonly Dirent[]> => {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
};

export const realPathSafe = async (target: string): Promise<string> => {
  try {
    return await realpath(target);
  } catch {
    return resolve(target);
  }
};

interface WalkContext {
  readonly visited: Set<string>;
  readonly buckets: ConventionManifestBuckets;
}

const classifyFile = (
  name: string,
  fullPath: string,
  inToolsDir: boolean,
  buckets: ConventionManifestBuckets,
): void => {
  if (name === 'machine.zf.json') {
    buckets.machines.push(fullPath);
    return;
  }
  if (name === 'actor.zf.json') {
    buckets.actors.push(fullPath);
    return;
  }
  const isLooseTool = inToolsDir && name.endsWith('.zf.json') && !RESERVED_ZF_JSON_NAMES.has(name);
  if (name === 'tool.zf.json' || isLooseTool) {
    buckets.tools.push(fullPath);
  }
};

const walkDirectory = async (
  dir: string,
  depth: number,
  inToolsDir: boolean,
  ctx: WalkContext,
): Promise<void> => {
  const canonical = await realPathSafe(dir);
  if (depth > MAX_WALK_DEPTH || ctx.visited.has(canonical)) {
    return;
  }
  ctx.visited.add(canonical);
  for (const entry of await readDirSafe(dir)) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
      await walkDirectory(fullPath, depth + 1, inToolsDir || entry.name === 'tools', ctx);
    } else if (entry.isFile()) {
      classifyFile(entry.name, fullPath, inToolsDir, ctx.buckets);
    }
  }
};

export const walkConventionManifests = async (
  rootDir: string,
): Promise<ConventionManifestBuckets> => {
  const buckets: ConventionManifestBuckets = { machines: [], tools: [], actors: [] };
  await walkDirectory(rootDir, 0, false, { visited: new Set(), buckets });
  return buckets;
};

const findDependencyDir = async (
  startDir: string,
  depName: string,
): Promise<string | undefined> => {
  let cursor = resolve(startDir);
  for (let hop = 0; hop <= MAX_PARENT_HOPS; hop += 1) {
    const candidate = join(cursor, 'node_modules', ...depName.split('/'));
    if ((await statSafe(join(candidate, 'package.json')))?.isFile()) {
      return candidate;
    }
    const parent = dirname(cursor);
    if (parent === cursor) {
      break;
    }
    cursor = parent;
  }
  return undefined;
};

export const resolveZedflowDependencyDirs = async (
  packageRoot: string,
  dependencyNames: readonly string[],
): Promise<readonly string[]> => {
  const dirs: string[] = [];
  for (const depName of dependencyNames) {
    const dir = await findDependencyDir(packageRoot, depName);
    if (dir === undefined) {
      continue;
    }
    try {
      const raw: unknown = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
      const zedflow = (Object(raw) as { zedflow?: unknown }).zedflow;
      if (typeof zedflow === 'object' && zedflow !== null) {
        dirs.push(dir);
      }
    } catch {
      continue;
    }
  }
  return dirs;
};
