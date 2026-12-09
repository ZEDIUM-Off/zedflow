import { basename, isAbsolute, resolve } from 'node:path';
import type { DiskScope, ScopePaths } from '@zf/config';
import { listBuiltinMachines } from '@zf/machines';
import type { AnyActorLogic } from 'xstate';
import {
  isActorLogic,
  isMachinePackage,
  isRecord,
  type LoadedMachinePackage,
  TsModuleLoader,
} from '../loader/ts-loader.ts';
import { fingerprintFile } from './fingerprint.ts';

export type MachineScope = 'builtin' | 'global' | 'project';

export interface DiscoveredMachine {
  readonly id: string;
  readonly version: string;
  readonly description: string;
  readonly scope: MachineScope;
  readonly tags: readonly string[];
  readonly source: string;
  readonly entryPath?: string;
  readonly fingerprint?: string;
  readonly logic?: AnyActorLogic;
  readonly machinePackage?: LoadedMachinePackage;
}

const readText = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;

const describeMachine = (
  id: string,
  value: unknown,
  scope: MachineScope,
  source: string,
): DiscoveredMachine => {
  if (!isActorLogic(value) && !isMachinePackage(value)) {
    throw new Error(`Machine "${id}" in ${source} must be an XState machine or machine package`);
  }
  const metadata: Record<string, unknown> = isRecord(value) ? value : {};
  return {
    id,
    version: readText(metadata['version'], '0.0.0'),
    description: readText(metadata['description'], ''),
    tags: isMachinePackage(value) ? value.tags : [],
    scope,
    source,
    ...(isMachinePackage(value) ? { machinePackage: value } : { logic: value }),
  };
};

const isDirectPath = (target: string): boolean =>
  target.startsWith('.') || isAbsolute(target) || target.endsWith('.ts');

export class MachineCatalog {
  readonly #paths: ScopePaths;
  readonly #loader = new TsModuleLoader(true);

  public constructor(paths: ScopePaths) {
    this.#paths = paths;
  }

  public async list(): Promise<readonly DiscoveredMachine[]> {
    const byId = new Map<string, DiscoveredMachine>();
    for (const entry of listBuiltinMachines()) {
      byId.set(
        entry.id,
        describeMachine(entry.id, entry.machinePackage, 'builtin', entry.packageName),
      );
    }
    await this.#loadScope('global', byId);
    await this.#loadScope('project', byId);
    return [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
  }

  public async get(target: string): Promise<DiscoveredMachine | undefined> {
    if (isDirectPath(target)) {
      return this.#loadPath(target);
    }
    return (await this.list()).find((entry) => entry.id === target);
  }

  async #loadScope(scope: DiskScope, target: Map<string, DiscoveredMachine>): Promise<void> {
    const file = this.#paths.configFile(scope);
    const config = await this.#loader.loadZedflowConfig(
      file,
      scope,
      this.#paths.cacheDir('project'),
    );
    for (const [id, machine] of Object.entries(config?.machines ?? {})) {
      target.set(id, describeMachine(id, machine, scope, file));
    }
  }

  async #loadPath(target: string): Promise<DiscoveredMachine> {
    const entryPath = resolve(this.#paths.cwd, target);
    const mod = await this.#loader.loadModule(entryPath, this.#paths.cacheDir('project'));
    const candidates = [
      mod['machinePackage'],
      mod['machine'],
      mod['default'],
      ...Object.values(mod),
    ];
    const value = candidates.find(isMachinePackage) ?? candidates.find(isActorLogic);
    const id = isRecord(value) ? readText(value['id'], basename(entryPath, '.ts')) : target;
    return {
      ...describeMachine(id, value, 'project', entryPath),
      entryPath,
      fingerprint: await fingerprintFile(entryPath),
    };
  }
}
