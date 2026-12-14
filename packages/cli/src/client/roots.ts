import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { RootTarget, ZedflowClient } from '@zf/client';
import { ScopePaths } from '@zf/config';
import { TsModuleLoader } from '../loader/ts-loader.ts';

/** Resolve exactly the requested directory. Never search ancestors or create root state. */
export const requireRoot = async (paths: ScopePaths, path: string): Promise<ScopePaths> => {
  const selected = new ScopePaths({ cwd: resolve(paths.cwd, path), globalDir: paths.globalDir });
  const folder = await stat(selected.projectDir).catch(() => undefined);
  if (!folder?.isDirectory()) {
    throw new Error(`No .zedflow directory found in ${path}`);
  }
  return selected;
};

/** Only the operator's global file can register a path. A remote peer supplies an opaque key. */
export const registeredRoots = async (paths: ScopePaths): Promise<ReadonlyMap<string, string>> => {
  const config = await new TsModuleLoader().loadZedflowConfig(
    paths.configFile('global'),
    'global',
    paths.cacheDir('global'),
  );
  return new Map(
    Object.entries(config?.roots ?? {}).map(([id, path]) => [id, resolve(paths.globalDir, path)]),
  );
};

type RootFactory = (paths: ScopePaths, rootId: string) => Promise<ZedflowClient>;
type Select = (target: RootTarget) => Promise<ZedflowClient>;

const selectRoot = (
  paths: ScopePaths,
  registry: ReadonlyMap<string, string>,
  create: RootFactory,
): Select => {
  const hosts = new Map<string, Promise<ZedflowClient>>();
  return async ({ rootId }) => {
    const path = registry.get(rootId);
    if (path === undefined) {
      throw new Error('Unknown root');
    }
    const host = hosts.get(rootId);
    if (host) {
      return host;
    }
    const opening = requireRoot(paths, path).then((verified) => create(verified, rootId));
    hosts.set(rootId, opening);
    try {
      return await opening;
    } catch (error) {
      hosts.delete(rootId);
      throw error;
    }
  };
};

const requireCapability = <T>(fn: T | undefined): T => {
  if (!fn) {
    throw new Error('Unavailable root operation');
  }
  return fn;
};

/** Route registered roots without opening any of them during discovery. */
export const globalHost = async (
  paths: ScopePaths,
  create: RootFactory,
): Promise<ZedflowClient> => {
  const registry = await registeredRoots(paths);
  const select = selectRoot(paths, registry, create);
  return {
    roots: async () => [...registry.keys()].map((id) => ({ id })),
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
