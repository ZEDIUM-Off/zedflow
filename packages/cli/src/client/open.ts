import type { ClientDefinition, ZedflowClient } from '@zf/client';
import { ScopePaths } from '@zf/config';
import type { KitActors } from '@zf/kit';
import { parseCliArgs, type CliFlags } from '../args/parser.ts';
import type { CliContext } from '../commands/context.ts';
import { createRootHost } from '../host/index.ts';
import { CliPresenter } from '../output/presenter.ts';
import { requireRoot } from './roots.ts';

export interface OpenRootOptions {
  readonly structure?: boolean;
  readonly cwd?: string;
  readonly globalDir?: string;
  readonly rootId?: string;
  readonly machineId?: string;
  readonly definitions?: Readonly<Record<string, ClientDefinition>>;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly kitActors?: Partial<KitActors>;
}

/** In-process application entry: no terminal, protocol, process supervision or remote path. */
export const openRoot = async (options: OpenRootOptions = {}): Promise<ZedflowClient> => {
  const paths = await requireRoot(new ScopePaths(options), '.');
  const context: CliContext = {
    paths,
    env: options.env ?? process.env,
    presenter: new CliPresenter(),
    ...(options.kitActors ? { kitActors: options.kitActors } : {}),
  };
  return configuredHost(context, parseCliArgs(options.structure ? ['--structure'] : []).flags, {
    rootId: options.rootId ?? 'root',
    ...(options.machineId !== undefined ? { machineId: options.machineId } : {}),
    ...(options.definitions ? { definitions: options.definitions } : {}),
  });
};

interface RootSelection {
  readonly rootId: string;
  readonly machineId?: string;
  readonly definitions?: Readonly<Record<string, ClientDefinition>>;
}

export const configuredHost = (
  ctx: CliContext,
  flags: CliFlags,
  selection: RootSelection,
): Promise<ZedflowClient> =>
  createRootHost({ ...ctx, clientCatalog: true }, { ...selection, flags });
