import { randomUUID } from 'node:crypto';
import type { AnyActorLogic, EventFromLogic, InputFrom, InspectionEvent, Snapshot } from 'xstate';
import { type DurableCheckpoint, type DurableSnapshot, createDurable } from 'xstate/durable';
import type { CheckpointBackend } from '../backends/contract.ts';
import { type RunLayout, assertValidRunId } from '../backends/layout.ts';
import { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import { RunIndex, type RunStatus } from '../trace/run-index.ts';
import { HostDurableAdapter } from './adapter.ts';
import { DurableRunContext, type RunStepState } from './run-context.ts';
import { DurableRunStore, readSnapshotStatus, toRunIdentity } from './run-store.ts';

export interface DurableRunnerOptions {
  readonly backend: CheckpointBackend;
  readonly index?: RunIndex;
  readonly layout?: RunLayout;
  readonly now?: () => number;
  readonly liveTimers?: boolean;
  readonly inspect?: (event: InspectionEvent) => void;
}

export interface RunExecutionOptions {
  readonly waitForTimers?: boolean;
  readonly signal?: AbortSignal;
  readonly traceSink?: JsonlTraceSink;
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

const createDefaultIndex = (options: DurableRunnerOptions): RunIndex => {
  if (options.index !== undefined) {
    return options.index;
  }
  if (options.backend.kind === 'fs' && options.layout !== undefined) {
    return new RunIndex({ filePath: options.layout.indexFile() });
  }
  return new RunIndex();
};

export class DurableRunner {
  public readonly backend: CheckpointBackend;
  public readonly index: RunIndex;
  readonly #store: DurableRunStore;
  readonly #layout: RunLayout | undefined;
  readonly #now: () => number;
  readonly #liveTimers: boolean;
  readonly #inspect: ((event: InspectionEvent) => void) | undefined;

  public constructor(options: DurableRunnerOptions) {
    this.backend = options.backend;
    this.index = createDefaultIndex(options);
    this.#now = options.now ?? Date.now;
    this.#store = new DurableRunStore({
      backend: this.backend,
      index: this.index,
      now: this.#now,
    });
    this.#layout = options.layout;
    this.#liveTimers = options.liveTimers ?? true;
    this.#inspect = options.inspect;
  }

  public async start<TLogic extends AnyActorLogic>(
    options: StartRunOptions<TLogic>,
  ): Promise<DurableRunResult<TLogic>> {
    const runId = assertValidRunId(options.runId ?? `run-${randomUUID()}`);
    if (options.parentRunId !== undefined) {
      assertValidRunId(options.parentRunId);
    }
    const context = this.#openContext(runId, options.logic, options, options.parentRunId);
    try {
      const initial = await context.initialize(options.input);
      return await this.stepUntilSettled(context, initial);
    } finally {
      await context.dispose();
    }
  }

  public async send<TLogic extends AnyActorLogic>(
    runId: string,
    logic: TLogic,
    event: EventFromLogic<TLogic>,
    options: RunExecutionOptions = {},
  ): Promise<DurableRunResult<TLogic>> {
    const context = this.#openContext(assertValidRunId(runId), logic, options);
    try {
      const restored = await context.restore();
      const restoredStatus = readSnapshotStatus(restored.snapshot);
      if (restoredStatus !== 'active') {
        throw new Error(`Cannot send event to non-active run "${runId}" (${restoredStatus})`);
      }
      const next = await context.applyEvent(restored.snapshot, event);
      return await this.stepUntilSettled(context, next);
    } finally {
      await context.dispose();
    }
  }

  public async resume<TLogic extends AnyActorLogic>(
    runId: string,
    logic: TLogic,
    options: RunExecutionOptions = {},
  ): Promise<DurableRunResult<TLogic>> {
    const context = this.#openContext(assertValidRunId(runId), logic, options);
    try {
      const restored = await context.restore();
      return await this.stepUntilSettled(context, restored);
    } finally {
      await context.dispose();
    }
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
        return this.#finishAborted(context, current);
      }
      current = await context.applyEvent(current.snapshot, nextEvent);
    }
    const status = resolveSettledStatus(readSnapshotStatus(current.snapshot));
    await this.#store.markStatus(context.identity, status);
    return { runId: context.identity.runId, ...current, status };
  }

  async #finishAborted<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    current: RunStepState<TLogic>,
  ): Promise<DurableRunResult<TLogic>> {
    await context.markAborted(current.snapshot);
    return { runId: context.identity.runId, ...current, status: 'stopped' };
  }

  #openContext<TLogic extends AnyActorLogic>(
    runId: string,
    logic: TLogic,
    options: RunExecutionOptions,
    parentRunId?: string,
  ): DurableRunContext<TLogic> {
    const traceSink = this.#resolveTraceSink(runId, options.traceSink);
    const adapter = new HostDurableAdapter<TLogic>({
      runId,
      now: this.#now,
      liveTimers: this.#liveTimers,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
    const durable = createDurable(logic, adapter, {
      inspect: (event) => {
        traceSink.inspect(event);
        this.#inspect?.(event);
      },
    });
    return new DurableRunContext({
      identity: toRunIdentity(runId, durable, parentRunId),
      durable,
      adapter,
      traceSink,
      store: this.#store,
      waitForTimers: options.waitForTimers ?? false,
    });
  }

  #resolveTraceSink(runId: string, explicit?: JsonlTraceSink): JsonlTraceSink {
    if (explicit !== undefined) {
      return explicit;
    }
    return new JsonlTraceSink({
      runId,
      now: this.#now,
      ...(this.backend.kind === 'fs' && this.#layout !== undefined
        ? { filePath: this.#layout.traceFile(runId) }
        : {}),
    });
  }
}
