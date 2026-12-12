import {
  type DurableRunResult,
  DurableRunner,
  JsonlTraceSink,
  openFsBackend,
  openMemoryBackend,
  type RunExecutionOptions,
} from '@zf/durable';
import { createKitEffectPolicyResolver } from '@zf/kit';
import type { AnyActorLogic, EventObject } from 'xstate';
import type { CliFlags } from '../args/parser.ts';
import { MachineCatalog } from '../discovery/catalog.ts';
import type { CliContext } from '../commands/context.ts';
import { buildMachineInput } from '../commands/run-options.ts';
import { type ResolvedRunEnvironment, RunRuntimeBuilder } from '../commands/run-runtime.ts';

export interface RunSummaryPayload {
  readonly runId: string;
  readonly machineId: string;
  readonly status: string;
  readonly durable: boolean;
  readonly state: unknown;
  readonly output?: unknown;
  readonly lastReply?: string;
  readonly turnCount?: number;
  readonly traceFile?: string;
  readonly error?: string;
}

export type RunEvent = EventObject & Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readContextMetrics = (
  snapshot: Record<string, unknown>,
): { readonly lastReply?: string; readonly turnCount?: number } => {
  const context = isRecord(snapshot['context']) ? snapshot['context'] : undefined;
  const lastReply = typeof context?.['lastReply'] === 'string' ? context['lastReply'] : undefined;
  const turnCount = typeof context?.['turnCount'] === 'number' ? context['turnCount'] : undefined;
  return {
    ...(lastReply !== undefined ? { lastReply } : {}),
    ...(turnCount !== undefined ? { turnCount } : {}),
  };
};

const readErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : 'Machine failed';

const extractRunSummary = (
  machineId: string,
  durable: boolean,
  result: DurableRunResult<AnyActorLogic>,
  traceFile: string | undefined,
): RunSummaryPayload => {
  const snapshot = result.snapshot as unknown as Record<string, unknown>;
  return {
    runId: result.runId,
    machineId,
    status: result.status,
    durable,
    state: snapshot['value'] ?? null,
    ...(snapshot['output'] !== undefined ? { output: snapshot['output'] } : {}),
    ...readContextMetrics(snapshot),
    ...(result.status === 'error' ? { error: readErrorMessage(snapshot['error']) } : {}),
    ...(traceFile !== undefined ? { traceFile } : {}),
  };
};

const createRunner = async (
  env: ResolvedRunEnvironment,
  flags: CliFlags,
): Promise<{
  readonly runner: DurableRunner;
  readonly traceFile: (runId: string) => string | undefined;
}> => {
  const fsBackend = env.ephemeral ? undefined : openFsBackend(env.runsDir);
  const backend = fsBackend ?? openMemoryBackend();
  const restartLimit = flags.restartLimit ?? env.restartLimit;
  const runner = await DurableRunner.open(backend, {
    resolveEffectPolicy: createKitEffectPolicyResolver(env.tools),
    ...(restartLimit !== undefined ? { restartLimit } : {}),
  });
  return { runner, traceFile: (runId) => fsBackend?.layout.traceFile(runId) };
};

const followupRequestId = (
  base: string | undefined,
  index: number,
  total: number,
): string | undefined => {
  if (base === undefined) {
    return undefined;
  }
  return total === 1 ? base : `${base}:${String(index)}`;
};

export interface LocalRunRequest {
  readonly machineId: string;
  readonly flags: CliFlags;
  readonly events?: readonly RunEvent[];
}

/** Operator-side execution with full local authority; never export through a remote host. */
export class LocalExecutionClient {
  readonly #runtime = new RunRuntimeBuilder();
  public async run(ctx: CliContext, request: LocalRunRequest): Promise<RunSummaryPayload> {
    const { machineId, flags } = request;
    const entry = await new MachineCatalog(ctx.paths).get(machineId);
    if (!entry) {
      throw new Error(`Machine "${machineId}" not found`);
    }
    const env = await this.#runtime.prepare(ctx, entry, flags);
    const { runner, traceFile } = await createRunner(env, flags);
    const initial = await this.#startOrResume(runner, env, flags);
    const result = await this.#sendFollowups(runner, env.logic, initial, request);
    return extractRunSummary(machineId, !env.ephemeral, result, traceFile(result.runId));
  }
  async #startOrResume(
    runner: DurableRunner,
    env: ResolvedRunEnvironment,
    flags: CliFlags,
  ): Promise<DurableRunResult<AnyActorLogic>> {
    const execOptions = this.#execOptions(flags, env.ephemeral);
    if (flags.resume !== undefined) {
      return runner.resume(flags.resume, env.logic, execOptions);
    }
    return runner.start({
      logic: env.logic,
      input: buildMachineInput(env, flags),
      ...execOptions,
      ...(flags.requestId !== undefined ? { requestId: flags.requestId } : {}),
    });
  }

  async #sendFollowups(
    runner: DurableRunner,
    logic: AnyActorLogic,
    initial: DurableRunResult<AnyActorLogic>,
    { flags, events }: LocalRunRequest,
  ): Promise<DurableRunResult<AnyActorLogic>> {
    const baseOptions = this.#execOptions(flags, runner.backend.kind === 'memory');
    const followups: readonly RunEvent[] = [
      ...(flags.resume !== undefined && flags.prompt !== undefined
        ? [{ type: 'PROMPT', text: flags.prompt }]
        : []),
      ...(events ?? []),
    ];
    let current = initial;
    for (let index = 0; index < followups.length; index += 1) {
      const event = followups[index];
      if (current.status !== 'waiting' || event === undefined) {
        break;
      }
      const requestId = followupRequestId(flags.requestId, index, followups.length);
      const options = requestId !== undefined ? { ...baseOptions, requestId } : baseOptions;
      current = await runner.send(current.runId, logic, event, options);
    }
    return current;
  }

  #execOptions(flags: CliFlags, ephemeral: boolean): RunExecutionOptions {
    return flags.trace && ephemeral
      ? { traceSink: new JsonlTraceSink({ runId: flags.resume ?? 'ephemeral' }) }
      : {};
  }
}
