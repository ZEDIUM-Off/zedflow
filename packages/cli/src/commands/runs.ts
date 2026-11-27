import type { RunIndexEntry, RunStatus } from '@zf/durable';
import type { ParsedCliArgs } from '../args/parser.ts';
import type { CliContext } from './context.ts';
import { type RunInspectPayload, RunStoreReader } from './runs-reader.ts';

const VALID_STATUSES = new Set<RunStatus>(['running', 'waiting', 'done', 'error', 'stopped']);

const parseRunStatus = (raw: string | undefined): RunStatus | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw === 'active' ? 'running' : raw;
  if (VALID_STATUSES.has(normalized as RunStatus)) {
    return normalized as RunStatus;
  }
  throw new Error(
    `Invalid status "${raw}": expected active, running, waiting, done, error, or stopped`,
  );
};

const formatListHuman = (runs: readonly RunIndexEntry[]): string => {
  if (runs.length === 0) {
    return 'No runs found.';
  }
  return runs
    .map(
      (run) =>
        `${run.runId}  ${run.machineId}  [${run.status}]  checkpoints=${String(run.checkpointCount)}  updated=${run.updatedAt}`,
    )
    .join('\n');
};

const formatInspectHuman = (payload: RunInspectPayload): string => {
  const lines = [
    `runId: ${payload.runId}`,
    `machine: ${payload.machineId}`,
    `status: ${payload.status}`,
    `state: ${JSON.stringify(payload.state)}`,
    `steps: ${String(payload.steps)}`,
    `effects: ${String(payload.effects.length)}`,
  ];
  for (const effect of payload.effects) {
    const reason = effect.interruptionReason ? ` reason=${effect.interruptionReason}` : '';
    lines.push(
      `  - ${effect.effectKey} [${effect.status}] policy=${effect.replayPolicy} attempts=${String(effect.attempts)}${reason}`,
    );
  }
  lines.push(`children: ${String(payload.children.length)}`);
  for (const child of payload.children) {
    lines.push(`  - ${child.runId} (${child.machineId}) [${child.status}]`);
  }
  return lines.join('\n');
};

const formatTraceHuman = (events: readonly unknown[]): string =>
  events.length === 0
    ? 'No trace events recorded.'
    : events.map((event) => JSON.stringify(event)).join('\n');

export class RunsCommand {
  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    if (action === 'list') {
      return this.#list(ctx, parsed);
    }
    if (action === 'inspect') {
      return this.#inspect(ctx, parsed);
    }
    if (action === 'trace') {
      return this.#trace(ctx, parsed);
    }
    ctx.presenter.error(
      'Usage: zf runs <list|inspect <runId>|trace <runId>> [--dir <runsDir>] [--status <status>] [--machine <id>] [--limit <n>]',
    );
    return 1;
  }

  #openReader(ctx: CliContext, parsed: ParsedCliArgs): RunStoreReader {
    return new RunStoreReader(parsed.flags.dir ?? ctx.paths.runsDir('project'));
  }

  async #list(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const reader = this.#openReader(ctx, parsed);
    const status = parseRunStatus(parsed.flags.status);
    const runs = await reader.list({
      ...(status !== undefined ? { status } : {}),
      ...(parsed.flags.machine !== undefined ? { machineId: parsed.flags.machine } : {}),
      ...(parsed.flags.limit !== undefined ? { limit: parsed.flags.limit } : {}),
    });
    ctx.presenter.data(
      { runsDir: reader.runsDir, count: runs.length, runs },
      formatListHuman(runs),
    );
    return 0;
  }

  async #inspect(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const runId = parsed.subargs[1];
    if (runId === undefined || runId.length === 0) {
      ctx.presenter.error('Usage: zf runs inspect <runId> [--dir <runsDir>]');
      return 1;
    }
    const payload = await this.#openReader(ctx, parsed).inspect(runId);
    if (payload === undefined) {
      ctx.presenter.error(`Run "${runId}" not found`);
      return 1;
    }
    ctx.presenter.data(payload, formatInspectHuman(payload));
    return 0;
  }

  async #trace(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const runId = parsed.subargs[1];
    if (runId === undefined || runId.length === 0) {
      ctx.presenter.error('Usage: zf runs trace <runId> [--dir <runsDir>] [--limit <n>]');
      return 1;
    }
    const events = await this.#openReader(ctx, parsed).trace(runId, parsed.flags.limit);
    if (events === undefined) {
      ctx.presenter.error(`Run "${runId}" not found`);
      return 1;
    }
    ctx.presenter.data({ runId, count: events.length, events }, formatTraceHuman(events));
    return 0;
  }
}
