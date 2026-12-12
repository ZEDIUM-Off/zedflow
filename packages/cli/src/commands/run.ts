import type { ParsedCliArgs } from '../args/parser.ts';
import type { CliContext } from './context.ts';
import {
  LocalExecutionClient,
  type RunEvent,
  type RunSummaryPayload,
} from '../client/local-execution.ts';
import { isRecord } from '../loader/ts-loader.ts';
const parseEventsFlag = (raw: string | undefined): readonly RunEvent[] => {
  if (raw === undefined) {
    return [];
  }
  const parsed: unknown = JSON.parse(raw);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  for (const item of list) {
    if (!isRecord(item) || typeof item['type'] !== 'string') {
      throw new Error('--event must be a JSON object (or array) with a string "type" property');
    }
  }
  return list as readonly RunEvent[];
};

const formatRunHuman = (summary: RunSummaryPayload): string => {
  const lines = [
    `runId: ${summary.runId}`,
    `machine: ${summary.machineId}`,
    `status: ${summary.status} (${summary.durable ? 'durable' : 'ephemeral'})`,
    `state: ${JSON.stringify(summary.state)}`,
  ];
  if (summary.lastReply !== undefined && summary.lastReply.length > 0) {
    lines.push(`reply: ${summary.lastReply}`);
  }
  return lines.join('\n');
};

export class RunCommand {
  readonly #client = new LocalExecutionClient();

  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const machineId = parsed.subargs[0];
    if (machineId === undefined || machineId.length === 0) {
      ctx.presenter.error('Usage: zf run <machineId> [options]');
      return 1;
    }
    const summary = await this.#client.run(ctx, {
      machineId,
      flags: parsed.flags,
      events: parseEventsFlag(parsed.flags.event),
    });
    ctx.presenter.data(summary, formatRunHuman(summary));
    if (summary.error !== undefined) {
      ctx.presenter.error(`Machine "${machineId}" failed: ${summary.error}`);
    }
    return summary.status === 'error' ? 1 : 0;
  }
}
