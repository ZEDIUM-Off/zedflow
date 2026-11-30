import { randomUUID } from 'node:crypto';
import type { AnyActorLogic, EventFromLogic, InputFrom, InspectionEvent, Snapshot } from 'xstate';
import type { DurableCheckpoint, DurableSnapshot } from 'xstate/durable';
import type { CheckpointBackend } from '../backends/contract.ts';
import { type RunLayout, assertValidRunId } from '../backends/layout.ts';
import type { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import type { RunIndex, RunStatus } from '../trace/run-index.ts';
import {
  type EffectPolicyResolver,
  admitRequest,
  createDefaultIndex,
  openRunContext,
  resolveBackendLayout,
  resolveTraceSink,
} from './open-context.ts';
import type { DurableRunContext, RunStepState } from './run-context.ts';
import { DurableRunStore, readSnapshotStatus } from './run-store.ts';

export interface DurableRunnerOptions {
  readonly backend: CheckpointBackend;
  readonly index?: RunIndex;
  readonly layout?: RunLayout;
  readonly now?: () => number;
  readonly liveTimers?: boolean;
  readonly inspect?: (event: InspectionEvent) => void;
  readonly restartLimit?: number;
  readonly persistWithinMs?: number;
  readonly resolveEffectPolicy?: EffectPolicyResolver;
}

export interface RunExecutionOptions {
  readonly waitForTimers?: boolean;
  readonly signal?: AbortSignal;
  readonly traceSink?: JsonlTraceSink;
  readonly requestId?: string;
}

export interface StartRunOptions<TLogic extends AnyActorLogic> extends RunExecutionOptions {
  readonly logic: TLogic;
  readonly runId?: string;
  readonly input?: InputFrom<TLogic>;
  readonly parentRunId?: string;
}

export interface DurableRunResult<TLogic extends AnyActorLogic> {
  readonly runId: string;
  readonly snapshot: DurableSnapshot<TLogic>;
  readonly checkpoint: DurableCheckpoint;
  readonly status: RunStatus;
}

const resolveSettledStatus = (status: Snapshot<unknown>['status']): RunStatus =>
  status === 'active' ? 'waiting' : status;

const assertActiveRun = (runId: string, snapshot: Snapshot<unknown>): void => {
  const status = readSnapshotStatus(snapshot);
  if (status !== 'active') {
    throw new Error(`Cannot send event to non-active run "${runId}" (${status})`);
  }
};

const finishAborted = async <TLogic extends AnyActorLogic>(
  context: DurableRunContext<TLogic>,
  current: RunStepState<TLogic>,
): Promise<DurableRunResult<TLogic>> => {
  await context.markAborted(current.snapshot);
  return { runId: context.identity.runId, ...current, status: 'stopped' };
};

type RunnerOpenDefaults = Pick<
  DurableRunnerOptions,
  'inspect' | 'restartLimit' | 'persistWithinMs' | 'resolveEffectPolicy'
>;

export class DurableRunner {
  public readonly backend: CheckpointBackend;
  public readonly index: RunIndex;
  readonly #store: DurableRunStore;
  readonly #layout: RunLayout | undefined;
  readonly #now: () => number;
  readonly #liveTimers: boolean;
  readonly #defaults: RunnerOpenDefaults;

  public constructor(options: DurableRunnerOptions) {
    this.backend = options.backend;
    this.#layout = resolveBackendLayout(options.backend, options.layout);
    this.index = createDefaultIndex(options.backend, options.index, this.#layout);
    this.#now = options.now ?? Date.now;
    this.#store = new DurableRunStore({ backend: this.backend, index: this.index, now: this.#now });
    this.#liveTimers = options.liveTimers ?? true;
    this.#defaults = {
      ...(options.inspect !== undefined ? { inspect: options.inspect } : {}),
      ...(options.restartLimit !== undefined ? { restartLimit: options.restartLimit } : {}),
      ...(options.persistWithinMs !== undefined
        ? { persistWithinMs: options.persistWithinMs }
        : {}),
      ...(options.resolveEffectPolicy !== undefined
        ? { resolveEffectPolicy: options.resolveEffectPolicy }
        : {}),
    };
  }

  public static open(
    backend: CheckpointBackend,
    options: Omit<DurableRunnerOptions, 'backend'> = {},
  ): Promise<DurableRunner> {
    const layout = resolveBackendLayout(backend, options.layout);
    return Promise.resolve(
      new DurableRunner({ ...options, backend, ...(layout !== undefined ? { layout } : {}) }),
    );
  }

  public async start<TLogic extends AnyActorLogic>(
    options: StartRunOptions<TLogic>,
  ): Promise<DurableRunResult<TLogic>> {
    const existing =
      options.requestId !== undefined
        ? await this.backend.loadRequest?.(`start:${options.requestId}`)
        : undefined;
    if (existing !== undefined) {
      return this.resume(existing.runId, options.logic, options);
    }
    const runId = assertValidRunId(options.runId ?? `run-${randomUUID()}`);
    if (options.parentRunId !== undefined) {
      assertValidRunId(options.parentRunId);
    }
    if (options.requestId !== undefined) {
      const meta = { requestId: options.requestId, runId, kind: 'start' as const };
      await admitRequest(this.backend, `start:${options.requestId}`, meta, this.#now);
    }
    return this.#runWithContext(runId, options, async (context) =>
      this.stepUntilSettled(context, await context.initialize(options.input)),
    );
  }

  public async send<TLogic extends AnyActorLogic>(
    runId: string,
    logic: TLogic,
    event: EventFromLogic<TLogic>,
    options: RunExecutionOptions = {},
  ): Promise<DurableRunResult<TLogic>> {
    const validRunId = assertValidRunId(runId);
    const scopeKey =
      options.requestId !== undefined ? `send:${validRunId}:${options.requestId}` : undefined;
    if (scopeKey !== undefined && (await this.backend.loadRequest?.(scopeKey)) !== undefined) {
      return this.resume(validRunId, logic, options);
    }
    return this.#runWithContext(validRunId, { ...options, logic }, async (context) => {
      const restored = await context.restore();
      assertActiveRun(runId, restored.snapshot);
      if (scopeKey !== undefined && options.requestId !== undefined) {
        const meta = { requestId: options.requestId, runId: validRunId, kind: 'send' as const };
        await admitRequest(this.backend, scopeKey, meta, this.#now);
      }
      return this.stepUntilSettled(context, await context.applyEvent(restored.snapshot, event));
    });
  }

  public async resume<TLogic extends AnyActorLogic>(
    runId: string,
    logic: TLogic,
    options: RunExecutionOptions = {},
  ): Promise<DurableRunResult<TLogic>> {
    return this.#runWithContext(assertValidRunId(runId), { ...options, logic }, async (context) =>
      this.stepUntilSettled(context, await context.restore()),
    );
  }

  public async stepUntilSettled<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    initial: RunStepState<TLogic>,
  ): Promise<DurableRunResult<TLogic>> {
    let current = initial;
    while (readSnapshotStatus(current.snapshot) === 'active') {
      context.adapter.timers.advanceTo(this.#now());
      if (!context.shouldContinue(current.checkpoint)) {
        break;
      }
      const nextEvent = await context.awaitNextEvent();
      if (nextEvent === undefined) {
        return finishAborted(context, current);
      }
      current = await context.applyEvent(current.snapshot, nextEvent);
    }
    const status = resolveSettledStatus(readSnapshotStatus(current.snapshot));
    await this.#store.markStatus(context.identity, status);
    return { runId: context.identity.runId, ...current, status };
  }

  async #runWithContext<TLogic extends AnyActorLogic>(
    runId: string,
    options: StartRunOptions<TLogic>,
    run: (context: DurableRunContext<TLogic>) => Promise<DurableRunResult<TLogic>>,
  ): Promise<DurableRunResult<TLogic>> {
    const traceSink =
      options.traceSink ?? resolveTraceSink(runId, this.backend, this.#now, this.#layout);
    const context = openRunContext({
      runId,
      logic: options.logic,
      backend: this.backend,
      store: this.#store,
      traceSink,
      now: this.#now,
      liveTimers: this.#liveTimers,
      waitForTimers: options.waitForTimers ?? false,
      ...this.#defaults,
      ...(options.parentRunId !== undefined ? { parentRunId: options.parentRunId } : {}),
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
    try {
      return await run(context);
    } finally {
      await context.dispose();
    }
  }
}
