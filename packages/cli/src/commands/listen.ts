import { resolve } from 'node:path';
import type { ZedflowClient } from '@zf/client';
import { listenUnix, serveStdio } from '@zf/server';
import { scopeRun } from '../host/index.ts';
import type { ParsedCliArgs } from '../args/parser.ts';
import { exposedHost } from '../client/grants.ts';
import { globalHost, requireRoot } from '../client/roots.ts';
import { launch } from '../client/request.ts';
import { configuredHost } from '../client/open.ts';
import type { CliContext } from './context.ts';

const serve = async (client: ZedflowClient, socket?: string): Promise<number> => {
  const handle =
    socket === undefined ? serveStdio(client) : await listenUnix(resolve(socket), client);
  const close = (): void => {
    void handle.close();
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  try {
    await handle.closed;
    return 0;
  } finally {
    process.off('SIGINT', close);
    process.off('SIGTERM', close);
    await handle.close();
  }
};

const validateScope = ({ flags, subargs }: ParsedCliArgs): void => {
  if (
    [flags.root, flags.attach, flags.resume, flags.prompt, flags.input, flags.event].some(
      (value) => value !== undefined,
    ) ||
    flags.zcp
  ) {
    throw new Error('Use an exact directory to scope zf serve');
  }
  if (subargs.length > 1) {
    throw new Error('Usage: zf serve [root-directory]');
  }
};
const environment = async (ctx: CliContext, parsed: ParsedCliArgs): Promise<ZedflowClient> => {
  const { subargs, flags } = parsed;
  validateScope(parsed);
  const path = subargs[0];
  if (path === undefined) {
    if (flags.dir !== undefined || flags.machine !== undefined) {
      throw new Error('Use an explicit root directory with --machine or --dir');
    }
    return globalHost(ctx.paths, (paths, rootId) =>
      configuredHost({ ...ctx, paths }, flags, { rootId }),
    );
  }
  const paths = await requireRoot(ctx.paths, path);
  return configuredHost({ ...ctx, paths }, flags, {
    rootId: 'root',
    ...(flags.machine !== undefined ? { machineId: flags.machine } : {}),
  });
};

const singleRun = async (ctx: CliContext, parsed: ParsedCliArgs): Promise<ZedflowClient> => {
  if (
    parsed.flags.event !== undefined ||
    parsed.flags.root !== undefined ||
    parsed.flags.allowStart ||
    parsed.flags.machine !== undefined
  ) {
    throw new Error('Use runs send after opening a local run endpoint');
  }
  const paths = await requireRoot(ctx.paths, '.');
  const client = await configuredHost({ ...ctx, paths }, parsed.flags, { rootId: 'root' });
  const { rootId, runId } = await launch(client, parsed);
  return scopeRun(client, { rootId, runId });
};

export class ServeCommand {
  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const client =
      parsed.command === 'run' ? await singleRun(ctx, parsed) : await environment(ctx, parsed);
    return serve(exposedHost(client, parsed.flags), parsed.flags.socket);
  }
}
