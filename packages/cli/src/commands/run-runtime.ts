import { CredentialBarrier, LayeredCredentialStore, ModelRegistry } from '@zf/ai';
import {
  ConfigResolver,
  type DiskScope,
  JsonConfigLoader,
  mergeRecords,
  type ModelRef,
  parseEnvOverrides,
  parseSetFlags,
  parseSettingsFile,
  type SettingsFile,
} from '@zf/config';
import {
  createKitActorPlaceholders,
  createKitActors,
  type KitActors,
  PiModelCaller,
  RegistryToolExecutor,
} from '@zf/kit';
import { createAllTools, ToolRegistry } from '@zf/tools';
import type { AnyActorLogic } from 'xstate';
import { z } from 'zod';
import type { CliFlags } from '../args/parser.ts';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import type { TsModuleLoader } from '../loader/ts-loader.ts';
import type { CliContext } from './context.ts';

const looseRecordSchema = z.record(z.string(), z.unknown());

export interface ResolvedRunEnvironment {
  readonly config: Readonly<Record<string, unknown>>;
  readonly logic: AnyActorLogic;
  readonly toolRegistry: ToolRegistry;
  readonly ephemeral: boolean;
  readonly runsDir: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const resolveModelRefString = (model: unknown): string | undefined => {
  if (!isRecord(model)) {
    return undefined;
  }
  const { provider, id } = model;
  return typeof provider === 'string' && typeof id === 'string' ? `${provider}/${id}` : undefined;
};

export const buildMachineInput = (
  machineId: string,
  env: ResolvedRunEnvironment,
  flags: CliFlags,
  hasInjectedActors: boolean,
): Record<string, unknown> => {
  const input: Record<string, unknown> = {
    ...env.config,
    ...(flags.prompt !== undefined ? { prompt: flags.prompt } : {}),
  };
  if (input['model'] === undefined && machineId === 'agent') {
    if (!hasInjectedActors) {
      throw new Error(
        `Machine "${machineId}" requires a model. Pass --model <provider/id> or set model in settings.zf.json.`,
      );
    }
    input['model'] = { provider: 'fake', id: 'scripted' };
  }
  const derivedRef = resolveModelRefString(input['model']);
  if (derivedRef !== undefined && input['modelRef'] === undefined) {
    input['modelRef'] = derivedRef;
  }
  return input;
};

export const parseModelFlag = (raw: string): ModelRef => {
  const slash = raw.indexOf('/');
  const provider = slash > 0 ? raw.slice(0, slash).trim() : '';
  const id = slash > 0 ? raw.slice(slash + 1).trim() : '';
  if (provider.length === 0 || id.length === 0) {
    throw new Error(`Invalid --model "${raw}": expected "provider/modelId"`);
  }
  return { provider, id };
};

const parseConfigJson = (raw: string | undefined): Record<string, unknown> => {
  if (raw === undefined) {
    return {};
  }
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) {
    throw new Error('--config must be a JSON object');
  }
  return parsed;
};

const buildCliOverrideRecord = (flags: CliFlags): Record<string, unknown> => {
  const base = mergeRecords(parseSetFlags(flags.sets), parseConfigJson(flags.config));
  if (flags.model !== undefined) {
    base['model'] = parseModelFlag(flags.model);
  }
  if (flags.thinking !== undefined) {
    base['thinking'] = flags.thinking;
  }
  if (flags.tools !== undefined) {
    base['tools'] = flags.tools
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return base;
};

const readOptionalSettings = async (
  loader: JsonConfigLoader,
  file: string,
  scope: DiskScope,
): Promise<SettingsFile | undefined> => {
  const raw = await loader.readOptionalJson(file, scope);
  return raw !== undefined ? parseSettingsFile(raw, { file, scope }) : undefined;
};

const sealCredentials = async (
  store: LayeredCredentialStore,
  barrier: CredentialBarrier,
): Promise<void> => {
  for (const info of await store.list()) {
    const cred = (await store.resolveWithProvenance(info.providerId))?.credential;
    if (cred?.type === 'api_key' && cred.key !== undefined) {
      barrier.seal(info.providerId, { apiKey: cred.key });
    } else if (cred?.type === 'oauth') {
      barrier.seal(info.providerId, { access: cred.access, refresh: cred.refresh });
    }
  }
};

export class RunRuntimeBuilder {
  readonly #loader = new JsonConfigLoader();
  readonly #resolver = new ConfigResolver();

  public async prepare(
    ctx: CliContext,
    entry: DiscoveredMachine,
    flags: CliFlags,
    moduleLoader: TsModuleLoader,
  ): Promise<ResolvedRunEnvironment> {
    const config = await this.#resolveConfig(ctx, entry, flags);
    const rawLogic =
      entry.builtin !== undefined
        ? entry.builtin.machinePackage.createLogic(undefined)
        : (await moduleLoader.loadMachine(entry.entryPath ?? '', config)).logic;
    const toolRegistry = new ToolRegistry();
    toolRegistry.registerMany(createAllTools(ctx.paths.cwd), 'builtin');
    const actors: KitActors =
      ctx.kitActors !== undefined
        ? { ...createKitActorPlaceholders(), ...ctx.kitActors }
        : await this.#buildLiveActors(ctx, toolRegistry);
    const storage = this.#resolveStorage(ctx, config, flags);
    return { config, logic: this.#provideActors(rawLogic, actors), toolRegistry, ...storage };
  }

  async #buildLiveActors(ctx: CliContext, tools: ToolRegistry): Promise<KitActors> {
    const store = new LayeredCredentialStore({ paths: ctx.paths, env: ctx.env });
    const barrier = new CredentialBarrier();
    await sealCredentials(store, barrier);
    const registry = new ModelRegistry({ credentials: store.toPiCredentialStore() });
    await registry.loadFromPaths(ctx.paths);
    return createKitActors({
      modelCaller: new PiModelCaller({ registry, credentials: barrier }),
      toolExecutor: new RegistryToolExecutor({ registry: tools, credentials: barrier }),
    });
  }

  #resolveStorage(
    ctx: CliContext,
    config: Readonly<Record<string, unknown>>,
    flags: CliFlags,
  ): { readonly ephemeral: boolean; readonly runsDir: string } {
    const storage = isRecord(config['storage']) ? config['storage'] : undefined;
    const ephemeral = flags.ephemeral || storage?.['mode'] === 'ephemeral';
    const configuredDir = typeof storage?.['dir'] === 'string' ? storage['dir'] : undefined;
    return { ephemeral, runsDir: flags.dir ?? configuredDir ?? ctx.paths.runsDir('project') };
  }

  #provideActors(logic: AnyActorLogic, actors: KitActors): AnyActorLogic {
    if (typeof logic === 'object' && logic !== null && 'provide' in logic) {
      const machine = logic as {
        readonly provide: (input: { readonly actors: KitActors }) => AnyActorLogic;
      };
      if (typeof machine.provide === 'function') {
        return machine.provide({ actors });
      }
    }
    return logic;
  }

  async #resolveConfig(
    ctx: CliContext,
    entry: DiscoveredMachine,
    flags: CliFlags,
  ): Promise<Readonly<Record<string, unknown>>> {
    const globalFile = ctx.paths.settingsFile('global');
    const projectFile = ctx.paths.settingsFile('project');
    const globalSettings = await readOptionalSettings(this.#loader, globalFile, 'global');
    const projectSettings = await readOptionalSettings(this.#loader, projectFile, 'project');
    const cliOverrides = mergeRecords(parseEnvOverrides(ctx.env), buildCliOverrideRecord(flags));
    return this.#resolver.resolve({
      schema: looseRecordSchema,
      machineId: entry.id,
      machineDefaults: entry.manifest?.defaults,
      globalSettings,
      globalSource: globalFile,
      projectSettings,
      projectSource: projectFile,
      cliOverrides: Object.keys(cliOverrides).length > 0 ? cliOverrides : undefined,
    }).value;
  }
}
