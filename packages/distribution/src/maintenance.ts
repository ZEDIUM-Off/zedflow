import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { installArchive, prerequisites, probe } from './install.ts';
import type { Registry } from './registry.ts';
import { catalog, remoteArchive, type Asset } from './releases.ts';
import { channelOf, select, compare } from './versions.ts';

export interface Activation {
  readonly active: string;
  readonly version: string;
}
export type UpdateResult =
  | { readonly current: string; readonly latest: string; readonly available: boolean }
  | { readonly previous: string; readonly active: string };
export type Diagnosis =
  | { readonly home: string; readonly active: 'none'; readonly next: string }
  | {
      readonly home: string;
      readonly active: string;
      readonly node: string;
      readonly pnpm: string;
      readonly version: string;
      readonly docs: boolean;
    };

const ensureInstalled = async (
  registry: Registry,
  latest: string,
  entries: Asset[],
): Promise<void> => {
  const installed = registry.state.archives[latest];
  if (!installed) {
    installArchive(registry, await remoteArchive(latest, entries));
  } else if (installed !== entries.find((e) => e.version === latest)?.sha256) {
    throw new Error('Installed digest differs from release');
  }
};
export const update = async (registry: Registry, check: boolean): Promise<UpdateResult> => {
  const current = registry.state.active;
  if (!current || current === 'local') {
    throw new Error('Select a managed version first. Update linked checkouts with Git.');
  }
  const entries = await catalog();
  const latest = select([current, ...entries.map((entry) => entry.version)], channelOf(current));
  const available = compare(latest, current) > 0;
  if (check || !available) {
    return { current, latest, available };
  }
  await ensureInstalled(registry, latest, entries);
  activate(registry, latest);
  return { previous: current, active: latest };
};

export const activate = (registry: Registry, target: string): Activation => {
  const info = probe(registry.entry(target));
  if (target !== 'local' && target !== info.version) {
    throw new Error('Installed version mismatch');
  }
  registry.activate(target);
  return { active: target, version: info.version };
};
export const diagnose = (registry: Registry): Diagnosis => {
  if (!registry.state.active) {
    return { home: registry.home, active: 'none', next: 'Run zf versions, then zf use <version>.' };
  }
  const entry = registry.entry();
  return {
    home: registry.home,
    active: registry.state.active,
    node: process.versions.node,
    pnpm: prerequisites(registry.home),
    version: probe(entry).version,
    docs: existsSync(join(entry, '../../../../docs/index.md')),
  };
};
