import { terminalOptions } from '../client/terminal-options.ts';
import { resolve } from 'node:path';
import type { RunTarget, ZedflowClient } from '@zf/client';
import { connectUnix } from '@zf/server';
import type { ParsedCliArgs } from '../args/parser.ts';
import { configuredHost } from '../client/open.ts';
import { globalHost, requireProject } from '../client/projects.ts';
import { clientRequest, launch } from '../client/request.ts';
import type { CliContext } from './context.ts';

const terminal = async (
  client: ZedflowClient,
  parsed: ParsedCliArgs,
  signal: AbortSignal,
  cwd: string,
): Promise<number> => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('zf tui requires an interactive terminal');
  }
  const { flags } = parsed;
  const target: RunTarget = flags.attach
    ? { projectId: flags.project ?? 'project', runId: flags.attach }
    : await launch(client, parsed, 'agent');
  const { runTui } = await import('@zf/tui');
  await runTui(
    client,
    { projectId: target.projectId, runId: target.runId },
    terminalOptions(flags, cwd, signal),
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
        return await terminal(client, parsed, controller.signal, ctx.paths.cwd);
      }
      const payload = await clientRequest(client, parsed);
      ctx.presenter.data(payload);
      return 0;
    } finally {
      await remote?.close();
    }
  }
}
