import { resolve } from 'node:path';
import { runtimeClient } from '../client/model-menu.ts';
import { parseCliArgs, type CliFlags } from '../args/parser.ts';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import { isRecord } from '../loader/ts-loader.ts';
import { ConfigDocumentStore } from './config-store.ts';
import type { CliContext } from './context.ts';
import { LiveActorFactory } from './live-actors.ts';
import { bindMachineCatalog } from './machine-config.ts';
import {
  bindRuntimeActors,
  prepareRuntimeMachine,
  type RuntimeMachine,
} from './runtime-machine.ts';

export interface ResolvedRunEnvironment extends RuntimeMachine {
  readonly client?: NonNullable<ReturnType<typeof runtimeClient>>;
  readonly config: Readonly<Record<string, unknown>>;
  readonly ephemeral: boolean;
  readonly runsDir: string;
  readonly restartLimit?: number;
}

const resolveDurable = (
  ctx: CliContext,
  config: Readonly<Record<string, unknown>>,
  flags: CliFlags,
): Pick<ResolvedRunEnvironment, 'ephemeral' | 'runsDir' | 'restartLimit'> => {
  const section = isRecord(config['durable']) ? config['durable'] : {};
  const dir = typeof section['dir'] === 'string' ? section['dir'] : ctx.paths.runsDir('project');
  const limit = typeof section['restartLimit'] === 'number' ? section['restartLimit'] : undefined;
  const restartLimit = flags.restartLimit ?? limit;
  return {
    ephemeral: flags.ephemeral || section['mode'] === 'ephemeral',
    runsDir: resolve(ctx.paths.cwd, flags.dir ?? dir),
    ...(restartLimit !== undefined ? { restartLimit } : {}),
  };
};

export class RunRuntimeBuilder {
  readonly #store = new ConfigDocumentStore();

  public async prepare(
    ctx: CliContext,
    entry: DiscoveredMachine,
    flags: CliFlags,
  ): Promise<ResolvedRunEnvironment> {
    const { value: config } = await this.#store.resolveEntry(
      ctx,
      { ...parseCliArgs(['run', entry.id]), flags },
      entry,
    );
    const { logic: rawLogic, ...machine } = prepareRuntimeMachine(entry, config, flags.tools);
    const durable = resolveDurable(ctx, config, flags);
    const factory = new LiveActorFactory(durable.ephemeral ? undefined : durable.runsDir);
    const actors = {
      ...(await factory.build(ctx, entry.id, config, machine.tools)),
      ...ctx.kitActors,
    };
    const configured = bindMachineCatalog(rawLogic, factory.catalog);
    const client = ctx.clientCatalog
      ? runtimeClient(entry, configured, factory.availability)
      : undefined;
    return {
      config,
      logic: bindRuntimeActors(configured, actors),
      ...(client ? { client } : {}),
      ...machine,
      ...durable,
    };
  }
}
