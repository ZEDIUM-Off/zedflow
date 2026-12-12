import { join } from 'node:path';
import { CodeArchive } from '@zf/kit';
import {
  formatFlatHuman,
  formatTreeHuman,
  formatInspectHuman,
  formatTraceHuman,
} from './runs-format.ts';
import type { RunStatus } from '@zf/durable';
import type { ParsedCliArgs } from '../args/parser.ts';
import type { CliContext } from './context.ts';
import { RunStoreReader } from './runs-reader.ts';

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

export class RunsCommand {
  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    if (action === 'list') {
      return this.#list(ctx, parsed);
    }
    if (action === 'inspect') {
      return this.#inspect(ctx, parsed);
    }
    if (action === 'code') {
      return this.#code(ctx, parsed);
    }
    if (action === 'trace') {
      return this.#trace(ctx, parsed);
    }
    ctx.presenter.error(
      'Usage: zf runs <list|inspect <runId>|code <runId>|trace <runId>> [--dir <runsDir>] [--flat] [--json] [--status <status>] [--machine <id>] [--limit <n>]',
    );
    return 1;
  }

  #openReader(ctx: CliContext, parsed: ParsedCliArgs): RunStoreReader {
    return new RunStoreReader(parsed.flags.dir ?? ctx.paths.runsDir('project'));
  }

  async #list(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const reader = this.#openReader(ctx, parsed);
    const status = parseRunStatus(parsed.flags.status);
    const query = {
      ...(status !== undefined ? { status } : {}),
      ...(parsed.flags.machine !== undefined ? { machineId: parsed.flags.machine } : {}),
      ...(parsed.flags.limit !== undefined ? { limit: parsed.flags.limit } : {}),
    };
    if (parsed.flags.flat) {
      const runs = await reader.listFlat(query);
      ctx.presenter.data(
        { runsDir: reader.runsDir, count: runs.length, runs },
        formatFlatHuman(runs),
      );
    } else {
      const runs = await reader.listTree(query);
      ctx.presenter.data(
        { runsDir: reader.runsDir, count: runs.length, runs },
        formatTreeHuman(runs),
      );
    }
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

  async #code(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const runId = parsed.subargs[1];
    const reader = this.#openReader(ctx, parsed);
    const revision = runId ? (await reader.inspect(runId))?.revision : undefined;
    if (!revision) {
      ctx.presenter.error(
        'No workspace for this run. Usage: zf runs code <runId> [--dir <runsDir>]',
      );
      return 1;
    }
    const workspace = new CodeArchive(join(reader.runsDir, '.code')).read(revision);
    const payload = { runId, revision, ...workspace };
    ctx.presenter.data(payload, JSON.stringify(payload, null, 2));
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
