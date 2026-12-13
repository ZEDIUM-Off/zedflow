import { terminalOptions } from '../client/terminal-options.ts';
import { createLocalTuiAuth } from '../client/local-auth.ts';
import { resolve } from 'node:path';
import type { RunTarget, ZedflowClient } from '@zf/client';
import { connectUnix } from '@zf/server';
import type { ParsedCliArgs } from '../args/parser.ts';
import { configuredHost } from '../client/open.ts';
import { globalHost, requireProject } from '../client/projects.ts';
import { clientRequest, launch } from '../client/request.ts';
import type { CliContext } from './context.ts';

const tuiSignals = ['SIGTERM', 'SIGHUP'] as const;

export interface SignalTarget {
  readonly once: (signal: (typeof tuiSignals)[number], listener: () => void) => unknown;
  readonly off: (signal: (typeof tuiSignals)[number], listener: () => void) => unknown;
}

export const withTuiSignals = async <T>(
  controller: AbortController,
  run: () => Promise<T>,
  target: SignalTarget = process,
): Promise<T> => {
  const abort = (): void => controller.abort();
  for (const signal of tuiSignals) {
    target.once(signal, abort);
  }
  try {
    return await run();
  } finally {
    for (const signal of tuiSignals) {
      target.off(signal, abort);
    }
  }
};

const terminal = async (
  ctx: CliContext,
  client: ZedflowClient,
  parsed: ParsedCliArgs,
  controller: AbortController,
): Promise<number> => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('zf tui requires an interactive terminal');
  }
  const { flags } = parsed;
  const target: RunTarget = flags.attach
    ? { projectId: flags.project ?? 'project', runId: flags.attach }
    : await launch(client, parsed, 'agent');
  const localAuth =
    flags.connect === undefined && flags.project === undefined
      ? createLocalTuiAuth(ctx)
      : undefined;
  const { runTui } = await import('@zf/tui');
  await withTuiSignals(controller, () =>
    runTui(
      client,
      { projectId: target.projectId, runId: target.runId },
      terminalOptions(flags, ctx.paths.cwd, controller.signal, localAuth),
    ),
  );
  return 0;
};

const localClient = async (ctx: CliContext, parsed: ParsedCliArgs): Promise<ZedflowClient> => {
  if (parsed.command === 'projects' || parsed.flags.project !== undefined) {
    return globalHost(ctx.paths, (paths, projectId) =>
      configuredHost({ ...ctx, paths }, parsed.flags, { projectId }),
    );
  }
  const paths = await requireProject(ctx.paths, '.');
  return configuredHost({ ...ctx, paths }, parsed.flags, { projectId: 'project' });
};

export class ClientCommand {
  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const path = parsed.flags.connect;
    const remote = path === undefined ? undefined : await connectUnix(resolve(path));
    const controller = new AbortController();
    try {
      const client = remote ?? (await localClient(ctx, parsed));
      if (parsed.command === 'tui') {
        void remote?.closed.then(() => controller.abort());
        return await terminal(ctx, client, parsed, controller);
      }
      const payload = await clientRequest(client, parsed);
      ctx.presenter.data(payload);
      return 0;
    } finally {
      await remote?.close();
    }
  }
}
