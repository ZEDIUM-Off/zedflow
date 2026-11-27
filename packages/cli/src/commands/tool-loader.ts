import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { JsonConfigLoader, parseToolManifest, type ScopePaths } from '@zf/config';
import { createAllTools, ToolRegistry, type ToolScope } from '@zf/tools';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import { ToolScanner } from '../discovery/tools-scan.ts';
import type { TsModuleLoader } from '../loader/ts-loader.ts';

export type { ToolRegistry };

const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const toRegistryScope = (scope: string): ToolScope => {
  if (scope === 'global' || scope === 'project' || scope === 'machine') {
    return scope;
  }
  return 'project';
};

const readDirEntries = async (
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

const listManifestPaths = async (dir: string): Promise<readonly string[]> => {
  const entries = await readDirEntries(dir);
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

export class RuntimeToolLoader {
  readonly #loader = new JsonConfigLoader();

  public async buildRegistry(
    paths: ScopePaths,
    entry: DiscoveredMachine,
    moduleLoader: TsModuleLoader,
  ): Promise<ToolRegistry> {
    const registry = new ToolRegistry();
    registry.registerMany(createAllTools(paths.cwd), 'builtin');
    await this.#loadDiscoveredTools(registry, paths, moduleLoader);
    await this.#loadMachineTools(registry, entry, moduleLoader);
    return registry;
  }

  async #loadDiscoveredTools(
    registry: ToolRegistry,
    paths: ScopePaths,
    moduleLoader: TsModuleLoader,
  ): Promise<void> {
    const discovered = await new ToolScanner(paths).list();
    for (const tool of discovered) {
      if (tool.scope !== 'builtin' && tool.entryPath !== undefined) {
        const loaded = await moduleLoader.loadTool(tool.entryPath);
        registry.register(loaded, toRegistryScope(tool.scope));
      }
    }
  }

  async #loadMachineTools(
    registry: ToolRegistry,
    entry: DiscoveredMachine,
    moduleLoader: TsModuleLoader,
  ): Promise<void> {
    if (entry.manifest?.toolsDir === undefined || entry.manifestPath === undefined) {
      return;
    }
    const toolsDir = resolve(dirname(entry.manifestPath), entry.manifest.toolsDir);
    for (const manifestPath of await listManifestPaths(toolsDir)) {
      const raw = await this.#loader.readOptionalJson(manifestPath);
      if (raw === undefined) {
        continue;
      }
      const manifest = parseToolManifest(raw, { file: manifestPath });
      if (manifest.entry !== undefined) {
        const entryPath = resolve(dirname(manifestPath), manifest.entry);
        registry.register(await moduleLoader.loadTool(entryPath), 'machine');
      }
    }
  }
}
