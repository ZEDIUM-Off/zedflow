import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ProjectTarget, ZedflowClient } from '@zf/client';
import { ScopePaths } from '@zf/config';
import { TsModuleLoader } from '../loader/ts-loader.ts';

/** Resolve exactly the requested directory. Never search ancestors or create project state. */
export const requireProject = async (paths: ScopePaths, path: string): Promise<ScopePaths> => {
  const selected = new ScopePaths({ cwd: resolve(paths.cwd, path), globalDir: paths.globalDir });
  const folder = await stat(selected.projectDir).catch(() => undefined);
  if (!folder?.isDirectory()) {
    throw new Error(`No .zedflow directory found in ${path}`);
  }
  return selected;
};

/** Only the operator's global file can register a path. A remote peer supplies an opaque key. */
export const registeredProjects = async (
  paths: ScopePaths,
): Promise<ReadonlyMap<string, string>> => {
  const config = await new TsModuleLoader().loadZedflowConfig(
    paths.configFile('global'),
    'global',
    paths.cacheDir('global'),
  );
  return new Map(
    Object.entries(config?.projects ?? {}).map(([id, path]) => [
      id,
      resolve(paths.globalDir, path),
    ]),
  );
};

type ProjectFactory = (paths: ScopePaths, projectId: string) => Promise<ZedflowClient>;
type Select = (target: ProjectTarget) => Promise<ZedflowClient>;

const selectProject = (
  paths: ScopePaths,
  registry: ReadonlyMap<string, string>,
  create: ProjectFactory,
): Select => {
  const hosts = new Map<string, Promise<ZedflowClient>>();
  return async ({ projectId }) => {
    const path = registry.get(projectId);
    if (path === undefined) {
      throw new Error('Unknown project');
    }
    const host = hosts.get(projectId);
    if (host) {
      return host;
    }
    const opening = requireProject(paths, path).then((verified) => create(verified, projectId));
    hosts.set(projectId, opening);
    try {
      return await opening;
    } catch (error) {
      hosts.delete(projectId);
      throw error;
    }
  };
};

const requireCapability = <T>(fn: T | undefined): T => {
  if (!fn) {
    throw new Error('Unavailable project operation');
  }
  return fn;
};

/** Route registered projects without opening any of them during discovery. */
export const globalHost = async (
  paths: ScopePaths,
  create: ProjectFactory,
): Promise<ZedflowClient> => {
  const registry = await registeredProjects(paths);
  const select = selectProject(paths, registry, create);
  return {
    projects: async () => [...registry.keys()].map((id) => ({ id })),
    machines: async (target) => (await select(target)).machines(target),
    runs: async (request) => (await select(request)).runs(request),
    read: async (target) => (await select(target)).read(target),
    subscribe: async (target, receive) => (await select(target)).subscribe(target, receive),
    query: async (request) => requireCapability((await select(request)).query)(request),
    check: async (request) => requireCapability((await select(request)).check)(request),
    send: async (request) => requireCapability((await select(request)).send)(request),
    start: async (request) => requireCapability((await select(request)).start)(request),
    resume: async (target) => requireCapability((await select(target)).resume)(target),
  };
};
