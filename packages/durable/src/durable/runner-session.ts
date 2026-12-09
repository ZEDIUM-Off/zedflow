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
import type { DurableRunResult, DurableRunnerOptions, StartRunOptions } from './runner-contract.ts';

export class RunnerSession {
  public readonly backend: CheckpointBackend;
  public readonly index: RunIndex;
  public readonly store: DurableRunStore;
  public readonly now: () => number;
  readonly #layout: RunLayout | undefined;
  readonly #options: DurableRunnerOptions;
  readonly #executeChild: ChildRunExecutor;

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

  async #execute<TLogic extends AnyActorLogic>(
    runId: string,
    options: StartRunOptions<TLogic>,
    run: (context: DurableRunContext<TLogic>) => Promise<DurableRunResult<TLogic>>,
  ): Promise<DurableRunResult<TLogic>> {
    await prepareRunArtifacts(this.backend, runId, this.#layout);
    const context = openRunContext({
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
    try {
      return await run(context);
    } finally {
      await context.dispose();
    }
  }
}
