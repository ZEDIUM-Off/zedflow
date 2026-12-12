import { randomUUID } from 'node:crypto';
import type { AnyActorLogic, AnyEventObject, EventFromLogic, Snapshot } from 'xstate';
import type { DurableSnapshot } from 'xstate/durable';
import { assertValidRunId } from '../backends/layout.ts';
import { childRunOptions, type ChildRunRequest } from './child-session.ts';
import { admitRequest } from './run-resources.ts';
import type { DurableRunContext, RunStepState } from './run-context.ts';
import { RunDriver, assertActiveRun } from './run-driver.ts';
import type {
  DurableRunResult,
  DurableRunnerOptions,
  LiveRunConnection,
  RunExecutionOptions,
  StartRunOptions,
} from './runner-contract.ts';
import { RunnerSession } from './runner-session.ts';

export type {
  DurableRunResult,
  DurableRunnerOptions,
  RunExecutionOptions,
  StartRunOptions,
} from './runner-contract.ts';

export class DurableRunner {
  public readonly backend: RunnerSession['backend'];
  public readonly index: RunnerSession['index'];
  readonly #session: RunnerSession;
  readonly #driver: RunDriver;

  public constructor(options: DurableRunnerOptions) {
    this.#session = new RunnerSession(options, (request) => this.#runChild(request));
    this.backend = this.#session.backend;
    this.index = this.#session.index;
    this.#driver = new RunDriver(this.#session.store, this.#session.now);
  }

  public static open(
    backend: DurableRunnerOptions['backend'],
    options: Omit<DurableRunnerOptions, 'backend'> = {},
  ): Promise<DurableRunner> {
    return Promise.resolve(new DurableRunner({ ...options, backend }));
  }

  /** Attaches without a lock using the owner's logic object; waiting runs need resume(). */
  public attach<TLogic extends AnyActorLogic>(
    runId: string,
    logic: TLogic,
  ): LiveRunConnection<TLogic> | undefined {
    return this.#session.attach(assertValidRunId(runId), logic);
  }

  public async start<TLogic extends AnyActorLogic>(
    options: StartRunOptions<TLogic>,
  ): Promise<DurableRunResult<TLogic>> {
    const candidateRunId = assertValidRunId(options.runId ?? `run-${randomUUID()}`);
    if (options.parentRunId !== undefined) {
      assertValidRunId(options.parentRunId);
    }
    const admission = await this.#admitStart(candidateRunId, options.requestId);
    const runId = admission.admitted ? candidateRunId : admission.record.runId;
    return this.#session.run(runId, options, async (context) => {
      const initial =
        admission.admitted || (await this.backend.load(runId)) === undefined
          ? await context.initialize(options.input)
          : await context.restore();
      return this.stepUntilSettled(context, initial);
    });
  }

  public async send<TLogic extends AnyActorLogic>(
    runId: string,
    logic: TLogic,
    event: EventFromLogic<TLogic>,
    options: RunExecutionOptions<TLogic> = {},
  ): Promise<DurableRunResult<TLogic>> {
    return this.#session.run(assertValidRunId(runId), { ...options, logic }, async (context) => {
      const restored = await context.restore();
      const existing =
        options.requestId === undefined
          ? undefined
          : await this.backend.loadRequest?.(`send:${runId}:${options.requestId}`);
      if (existing !== undefined) {
        return this.stepUntilSettled(context, restored);
      }
      assertActiveRun(runId, restored.snapshot);
      const checkResult = context.checkEvent(restored.snapshot, event);
      if (checkResult?.status === 'rejected') {
        return { runId, ...restored, status: 'waiting', checkResult };
      }
      if (!(await this.#admitSend(runId, options.requestId))) {
        return this.stepUntilSettled(context, restored);
      }
      const result = await this.#applyExternal(context, restored, event);
      return { ...result, ...(checkResult !== undefined ? { checkResult } : {}) };
    });
  }

  public async resume<TLogic extends AnyActorLogic>(
    runId: string,
    logic: TLogic,
    options: RunExecutionOptions<TLogic> = {},
  ): Promise<DurableRunResult<TLogic>> {
    return this.#session.run(assertValidRunId(runId), { ...options, logic }, async (context) =>
      this.stepUntilSettled(context, await context.restore()),
    );
  }

  public async stepUntilSettled<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    initial: RunStepState<TLogic>,
    onSnapshot?: (snapshot: DurableSnapshot<TLogic>) => void,
    onPark?: () => void,
  ): Promise<DurableRunResult<TLogic>> {
    return this.#driver.drive(context, initial, onSnapshot, onPark);
  }

  async #applyExternal<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    restored: RunStepState<TLogic>,
    event: EventFromLogic<TLogic>,
  ): Promise<DurableRunResult<TLogic>> {
    assertActiveRun(context.identity.runId, restored.snapshot);
    return this.stepUntilSettled(context, await context.applyEvent(restored.snapshot, event));
  }

  async #admitStart(runId: string, requestId?: string): ReturnType<typeof admitRequest> {
    const meta = {
      requestId: requestId ?? '',
      runId,
      kind: 'start' as const,
      admittedAt: new Date(this.#session.now()).toISOString(),
    };
    return requestId === undefined
      ? { admitted: true, record: meta }
      : admitRequest(this.backend, `start:${requestId}`, meta, this.#session.now);
  }

  async #admitSend(runId: string, requestId?: string): Promise<boolean> {
    if (requestId !== undefined) {
      return (
        await admitRequest(
          this.backend,
          `send:${runId}:${requestId}`,
          { requestId, runId, kind: 'send' },
          this.#session.now,
        )
      ).admitted;
    }
    return true;
  }

  async #runChild(request: ChildRunRequest): Promise<void> {
    const runId = request.descriptor.childRunId;
    const options = childRunOptions(request);
    await this.#session.run(runId, options, async (context) => {
      request.onReady((event: AnyEventObject) => context.adapter.events.push(event));
      let initial =
        (await this.backend.load(runId)) === undefined
          ? await context.initialize(request.input)
          : await context.restore();
      if (request.stop === true) {
        await context.markAborted(initial.snapshot as Snapshot<unknown>);
        return { runId, ...initial, status: 'stopped' };
      }
      if (request.event !== undefined) {
        assertActiveRun(runId, initial.snapshot as Snapshot<unknown>);
        initial = await context.applyEvent(initial.snapshot, request.event);
      }
      return this.stepUntilSettled(
        context,
        initial,
        (snapshot) => request.onSnapshot(snapshot as Snapshot<unknown>),
        request.onPark,
      );
    });
  }
}
