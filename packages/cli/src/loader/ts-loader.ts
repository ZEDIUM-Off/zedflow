import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { MachinePackageDefinition } from '@zf/kit';
import type { RegistryTool } from '@zf/tools';
import type { AnyActorLogic } from 'xstate';
import { fingerprintFile } from '../discovery/fingerprint.ts';

export interface LoadedMachineModule {
  readonly entryPath: string;
  readonly fingerprint: string;
  readonly machinePackage?: MachinePackageDefinition<unknown, AnyActorLogic, unknown>;
  readonly logic: AnyActorLogic;
}

const LOADER_URL = import.meta.url;
let hooksRegistered = false;

const isBareSpecifier = (specifier: string): boolean =>
  !specifier.startsWith('.') &&
  !specifier.startsWith('/') &&
  !specifier.startsWith('file:') &&
  !specifier.startsWith('node:');

const ensureModuleHooks = (): void => {
  if (hooksRegistered) {
    return;
  }
  hooksRegistered = true;
  registerHooks({
    resolve: (specifier, context, nextResolve) => {
      try {
        return nextResolve(specifier, context);
      } catch (error: unknown) {
        if (isBareSpecifier(specifier) && context.parentURL !== LOADER_URL) {
          return nextResolve(specifier, { ...context, parentURL: LOADER_URL });
        }
        throw error;
      }
    },
  });
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isMachinePackage = (
  value: unknown,
): value is MachinePackageDefinition<unknown, AnyActorLogic, unknown> =>
  isRecord(value) &&
  typeof value['id'] === 'string' &&
  typeof value['description'] === 'string' &&
  typeof value['createLogic'] === 'function';

const isActorLogic = (value: unknown): value is AnyActorLogic =>
  isRecord(value) && typeof value['transition'] === 'function';

const isRegistryTool = (value: unknown): value is RegistryTool =>
  isRecord(value) && typeof value['name'] === 'string' && typeof value['execute'] === 'function';

const findExportedPackage = (
  mod: Record<string, unknown>,
): MachinePackageDefinition<unknown, AnyActorLogic, unknown> | undefined => {
  const candidates = [mod['machinePackage'], mod['default'], ...Object.values(mod)];
  return candidates.find(isMachinePackage);
};

const findExportedLogic = (mod: Record<string, unknown>): AnyActorLogic | undefined => {
  const candidates = [mod['machine'], mod['default'], ...Object.values(mod)];
  return candidates.find(isActorLogic);
};

export class TsModuleLoader {
  readonly #cacheBust: boolean;

  public constructor(cacheBust = false) {
    this.#cacheBust = cacheBust;
  }

  public async loadModule(entryPath: string): Promise<Record<string, unknown>> {
    ensureModuleHooks();
    const resolved = resolve(entryPath);
    const fileUrl = pathToFileURL(resolved).href;
    const specifier = this.#cacheBust ? `${fileUrl}?v=${await fingerprintFile(resolved)}` : fileUrl;
    const loaded: unknown = await import(specifier);
    if (!isRecord(loaded)) {
      throw new Error(`Module "${resolved}" did not export an object namespace`);
    }
    return loaded;
  }

  public async loadMachine(entryPath: string, config?: unknown): Promise<LoadedMachineModule> {
    const resolved = resolve(entryPath);
    const fingerprint = await fingerprintFile(resolved);
    const mod = await this.loadModule(resolved);
    const pkg = findExportedPackage(mod);
    if (pkg !== undefined) {
      return {
        entryPath: resolved,
        fingerprint,
        machinePackage: pkg,
        logic: this.#instantiatePackage(pkg, config),
      };
    }
    const logic = findExportedLogic(mod);
    if (logic === undefined) {
      throw new Error(
        `Module "${resolved}" must export a MachinePackageDefinition or XState machine`,
      );
    }
    return { entryPath: resolved, fingerprint, logic };
  }

  #instantiatePackage(
    pkg: MachinePackageDefinition<unknown, AnyActorLogic, unknown>,
    config: unknown,
  ): AnyActorLogic {
    const logic = pkg.createLogic(config);
    if (!isActorLogic(logic)) {
      throw new Error(`Machine package "${pkg.id}" createLogic() did not return XState logic`);
    }
    return logic;
  }

  public async loadTool(entryPath: string): Promise<RegistryTool> {
    const resolved = resolve(entryPath);
    const mod = await this.loadModule(resolved);
    const candidates = [mod['tool'], mod['default'], ...Object.values(mod)];
    const found = candidates.find(isRegistryTool);
    if (found === undefined) {
      throw new Error(`Tool module "${resolved}" must export a tool with name and execute()`);
    }
    return found;
  }
}
