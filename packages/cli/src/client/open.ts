import type { ClientDefinition, ZedflowClient } from '@zf/client';
import { ScopePaths } from '@zf/config';
import type { KitActors } from '@zf/kit';
import { parseCliArgs, type CliFlags } from '../args/parser.ts';
import type { CliContext } from '../commands/context.ts';
import { createProjectHost } from '../host/index.ts';
import { CliPresenter } from '../output/presenter.ts';
import { requireProject } from './projects.ts';

export interface OpenProjectOptions {
  readonly structure?: boolean;
  readonly cwd?: string;
  readonly globalDir?: string;
  readonly projectId?: string;
  readonly machineId?: string;
  readonly definitions?: Readonly<Record<string, ClientDefinition>>;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly kitActors?: Partial<KitActors>;
}

/** In-process application entry: no terminal, protocol, process supervision or remote path. */
export const openProject = async (options: OpenProjectOptions = {}): Promise<ZedflowClient> => {
  const paths = await requireProject(new ScopePaths(options), '.');
  const context: CliContext = {
    paths,
    env: options.env ?? process.env,
    presenter: new CliPresenter(),
    ...(options.kitActors ? { kitActors: options.kitActors } : {}),
  };
  return configuredHost(context, parseCliArgs(options.structure ? ['--structure'] : []).flags, {
    projectId: options.projectId ?? 'project',
    ...(options.machineId !== undefined ? { machineId: options.machineId } : {}),
    ...(options.definitions ? { definitions: options.definitions } : {}),
  });
};

interface ProjectSelection {
  readonly projectId: string;
  readonly machineId?: string;
  readonly definitions?: Readonly<Record<string, ClientDefinition>>;
}

export const configuredHost = (
  ctx: CliContext,
  flags: CliFlags,
  selection: ProjectSelection,
): Promise<ZedflowClient> =>
  createProjectHost({ ...ctx, clientCatalog: true }, { ...selection, flags });
