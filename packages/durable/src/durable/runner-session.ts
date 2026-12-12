import type { AnyActorLogic } from 'xstate';
import type { CheckpointBackend } from '../backends/contract.ts';
import type { RunLayout } from '../backends/layout.ts';
import type { RunIndex } from '../trace/run-index.ts';
import type { ChildRunExecutor } from './child-session.ts';
import { openRunContext } from './open-context.ts';
import {
  createDefaultIndex,
  prepareRunArtifacts,
  resolveBackendLayout,
  resolveTraceSink,
} from './run-resources.ts';
import type { DurableRunContext } from './run-context.ts';
import { DurableRunStore } from './run-store.ts';
import type {
  DurableRunResult,
  DurableRunnerOptions,
  LiveRunConnection,
  StartRunOptions,
} from './runner-contract.ts';

export class RunnerSession {
  public readonly backend: CheckpointBackend;
  public readonly index: RunIndex;
  public readonly store: DurableRunStore;
  public readonly now: () => number;
  readonly #layout: RunLayout | undefined;
  readonly #options: DurableRunnerOptions;
  readonly #executeChild: ChildRunExecutor;
  readonly #active = new Map<
    string,
    { readonly logic: AnyActorLogic; readonly attach: () => LiveRunConnection<AnyActorLogic> }
  >();

  public constructor(options: DurableRunnerOptions, executeChild: ChildRunExecutor) {
    this.backend = options.backend;
    this.#options = options;
    this.#executeChild = executeChild;
    this.#layout = resolveBackendLayout(options.backend, options.layout);
    this.index = createDefaultIndex(options.backend, options.index, this.#layout);
    this.now = options.now ?? Date.now;
    this.store = new DurableRunStore({ backend: this.backend, index: this.index, now: this.now });
  }

  public async run<TLogic extends AnyActorLogic>(
    runId: string,
    options: StartRunOptions<TLogic>,
    run: (context: DurableRunContext<TLogic>) => Promise<DurableRunResult<TLogic>>,
  ): Promise<DurableRunResult<TLogic>> {
    const release = await this.backend.acquireRunLock(runId);
    try {
      return await this.#execute(runId, options, run);
    } finally {
      await release();
    }
  }

  public attach<TLogic extends AnyActorLogic>(
    runId: string,
    logic: TLogic,
  ): LiveRunConnection<TLogic> | undefined {
    const active = this.#active.get(runId);
    if (active === undefined) {
      return undefined;
    }
    if (active.logic !== logic) {
      throw new Error(`Active run "${runId}" belongs to different logic`);
    }
    return active.attach() as LiveRunConnection<TLogic>;
  }

  async #openContext<TLogic extends AnyActorLogic>(
    runId: string,
    options: StartRunOptions<TLogic>,
  ): Promise<DurableRunContext<TLogic>> {
    await prepareRunArtifacts(this.backend, runId, this.#layout);
    return openRunContext({
      ...this.#options,
      ...options,
      runId,
      store: this.store,
      now: this.now,
      liveTimers: this.#options.liveTimers ?? true,
      waitForTimers: options.waitForTimers ?? false,
      executeChild: this.#executeChild,
      traceSink: options.traceSink ?? resolveTraceSink(runId, this.backend, this.now, this.#layout),
    });
  }

  async #execute<TLogic extends AnyActorLogic>(
    runId: string,
    options: StartRunOptions<TLogic>,
    run: (context: DurableRunContext<TLogic>) => Promise<DurableRunResult<TLogic>>,
  ): Promise<DurableRunResult<TLogic>> {
    const context = await this.#openContext(runId, options);
    this.#active.set(runId, { logic: options.logic, attach: () => context.live.attach() });
    try {
      const result = await this.#runAndDispose(context, options, run);
      context.live.end(result.status);
      return result;
    } catch (error) {
      context.live.end('failed');
      throw error;
    } finally {
      this.#active.delete(runId);
    }
  }

  async #runAndDispose<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    options: StartRunOptions<TLogic>,
    run: (context: DurableRunContext<TLogic>) => Promise<DurableRunResult<TLogic>>,
  ): Promise<DurableRunResult<TLogic>> {
    try {
      options.onLive?.(context.live.attach());
      return await run(context);
    } finally {
      await context.dispose();
    }
  }
}
