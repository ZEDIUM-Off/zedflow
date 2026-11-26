import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  type DiskScope,
  JsonConfigLoader,
  parseToolManifest,
  type ScopePaths,
  type ToolManifest,
} from '@zf/config';
import { listBuiltinToolNames } from '@zf/tools';
import { fingerprintFile } from './fingerprint.ts';

export type DiscoveredToolScope = 'builtin' | 'global' | 'project';

export interface DiscoveredTool {
  readonly name: string;
  readonly scope: DiscoveredToolScope;
  readonly description: string;
  readonly readOnly: boolean;
  readonly tags: readonly string[];
  readonly manifestPath?: string;
  readonly entryPath?: string;
  readonly fingerprint?: string;
}

const READONLY_BUILTINS = new Set(['read', 'grep', 'find', 'ls']);

const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const readDirSafe = async (
  dir: string,
): Promise<
  readonly {
    readonly name: string;
    readonly isDirectory: () => boolean;
    readonly isFile: () => boolean;
  }[]
> => {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error: unknown) {
    if (isNotFound(error)) {
      return [];
    }
    throw error;
  }
};

const toBuiltinRecord = (name: string): DiscoveredTool => ({
  name,
  scope: 'builtin',
  description: `Built-in Pi tool (${name})`,
  readOnly: READONLY_BUILTINS.has(name),
  tags: ['builtin'],
});

const toDiskRecord = async (
  manifest: ToolManifest,
  scope: DiskScope,
  manifestPath: string,
): Promise<DiscoveredTool> => {
  const entryPath =
    manifest.entry !== undefined ? resolve(dirname(manifestPath), manifest.entry) : undefined;
  const fingerprint = await fingerprintFile(manifestPath);
  return {
    name: manifest.name,
    scope,
    description: manifest.description,
    readOnly: manifest.readOnly,
    tags: manifest.tags,
    manifestPath,
    fingerprint,
    ...(entryPath !== undefined ? { entryPath } : {}),
  };
};

const candidateManifestPaths = async (dir: string): Promise<readonly string[]> => {
  const entries = await readDirSafe(dir);
  const paths: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      paths.push(join(dir, entry.name, 'tool.zf.json'));
    } else if (entry.isFile() && entry.name.endsWith('.zf.json')) {
      paths.push(join(dir, entry.name));
    }
  }
  return paths.sort((left, right) => left.localeCompare(right));
};

export class ToolScanner {
  readonly #paths: ScopePaths;
  readonly #loader = new JsonConfigLoader();

  public constructor(paths: ScopePaths) {
    this.#paths = paths;
  }

  public async list(): Promise<readonly DiscoveredTool[]> {
    const byName = new Map<string, DiscoveredTool>();
    for (const name of listBuiltinToolNames()) {
      byName.set(name, toBuiltinRecord(name));
    }
    await this.#scanScope('global', byName);
    await this.#scanScope('project', byName);
    return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  public async get(name: string): Promise<DiscoveredTool | undefined> {
    const tools = await this.list();
    return tools.find((tool) => tool.name === name);
  }

  async #scanScope(scope: DiskScope, target: Map<string, DiscoveredTool>): Promise<void> {
    const dir = this.#paths.toolsDir(scope);
    const candidates = await candidateManifestPaths(dir);
    for (const manifestPath of candidates) {
      const raw = await this.#loader.readOptionalJson(manifestPath, scope);
      if (raw === undefined) {
        continue;
      }
      const manifest = parseToolManifest(raw, { file: manifestPath, scope });
      target.set(manifest.name, await toDiskRecord(manifest, scope, manifestPath));
    }
  }
}
