import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseZedflowConfig, type ZedflowConfig, type DiskScope } from '@zf/config';
import type { MachinePackageDefinition } from '@zf/kit';
import type { AnyActorLogic } from 'xstate';
import { fingerprintFile } from '../discovery/fingerprint.ts';
import { ensureModuleHooks } from './module-hooks.ts';

export type LoadedMachinePackage = MachinePackageDefinition<unknown, AnyActorLogic, unknown>;

export interface LoadedMachineModule {
  readonly entryPath: string;
  readonly fingerprint: string;
  readonly machinePackage?: LoadedMachinePackage;
  readonly logic: AnyActorLogic;
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isMachinePackage = (value: unknown): value is LoadedMachinePackage =>
  isRecord(value) && typeof value['id'] === 'string' && typeof value['createLogic'] === 'function';

export const isActorLogic = (value: unknown): value is AnyActorLogic =>
  isRecord(value) && typeof value['transition'] === 'function';

const isNotFound = (error: unknown): boolean => isRecord(error) && error['code'] === 'ENOENT';

export class TsModuleLoader {
  readonly #cacheBust: boolean;

  public constructor(cacheBust = false) {
    this.#cacheBust = cacheBust;
  }

  public async loadModule(entryPath: string, cacheDir?: string): Promise<Record<string, unknown>> {
    ensureModuleHooks(cacheDir);
    const resolved = resolve(entryPath);
    const fileUrl = pathToFileURL(resolved).href;
    const specifier = this.#cacheBust ? `${fileUrl}?v=${await fingerprintFile(resolved)}` : fileUrl;
    const loaded: unknown = await import(specifier);
    if (!isRecord(loaded)) {
      throw new Error(`Module "${resolved}" did not export an object namespace`);
    }
    return loaded;
  }

  public async loadZedflowConfig(
    filePath: string,
    scope?: DiskScope,
    cacheDir?: string,
  ): Promise<ZedflowConfig | undefined> {
    const file = resolve(filePath);
    try {
      await stat(file);
    } catch (error: unknown) {
      if (isNotFound(error)) {
        return undefined;
      }
      throw error;
    }
    const mod = await this.loadModule(file, cacheDir);
    return parseZedflowConfig(mod['default'], { file, ...(scope !== undefined ? { scope } : {}) });
  }

  public async loadMachine(entryPath: string, config?: unknown): Promise<LoadedMachineModule> {
    const resolved = resolve(entryPath);
    const fingerprint = await fingerprintFile(resolved);
    const mod = await this.loadModule(resolved);
    const candidates = [
      mod['machinePackage'],
      mod['machine'],
      mod['default'],
      ...Object.values(mod),
    ];
    const pkg = candidates.find(isMachinePackage);
    const logic =
      pkg !== undefined
        ? pkg.createLogic(pkg.config?.parse(config ?? pkg.config.defaults) ?? config)
        : candidates.find(isActorLogic);
    if (!isActorLogic(logic)) {
      throw new Error(`Module "${resolved}" must export a machine package or XState machine`);
    }
    return {
      entryPath: resolved,
      fingerprint,
      ...(pkg !== undefined ? { machinePackage: pkg } : {}),
      logic,
    };
  }
}
