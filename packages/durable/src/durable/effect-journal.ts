import type { AnyActor } from 'xstate';
import type {
  CheckpointBackend,
  EffectJournalEntry,
  EffectJournalState,
  EffectReplayPolicy,
} from '../backends/contract.ts';
import { assertValidRunId } from '../backends/layout.ts';
import {
  DurableEffectInterruptedError,
  type EffectInterruptionReason,
  type EffectPolicyResolution,
  makeFreshEntry,
  patchEntry,
  subscribeToolOutput,
  toErrorMessage,
} from './effect-policy.ts';

export {
  DurableEffectInterruptedError,
  computeEffectKey,
  type DurableEffectInterruptedErrorOptions,
  type EffectInterruptionContext,
  type EffectInterruptionReason,
  type EffectPolicyResolution,
  type EffectPolicyResolver,
} from './effect-policy.ts';

export interface DurableEffectJournalOptions {
  readonly runId: string;
  readonly backend: CheckpointBackend;
  readonly restartLimit?: number;
  readonly now?: () => number;
}

const DEFAULT_RESTART_LIMIT = 5;

const watchChunks = (
  actor: AnyActor,
  getCurrent: () => EffectJournalEntry | undefined,
  persist: (entry: EffectJournalEntry) => Promise<void>,
  now: () => number,
): (() => void) =>
  subscribeToolOutput(actor, (chunk) => {
    const cur = getCurrent();
    if (cur?.status === 'in_flight') {
      void persist(patchEntry(cur, { partialOutput: `${cur.partialOutput}${chunk}` }, now)).catch(
        () => undefined,
      );
    }
  });

const settleIfPresent = async (
  entry: EffectJournalEntry | undefined,
  patch: Partial<EffectJournalEntry>,
  persist: (next: EffectJournalEntry) => Promise<void>,
  now: () => number,
): Promise<void> => {
  if (entry !== undefined) {
    await persist(patchEntry(entry, patch, now));
  }
};

export class DurableEffectJournal {
  readonly #runId: string;
  readonly #backend: CheckpointBackend;
  readonly #restartLimit: number;
  readonly #now: () => number;
  #entries: Record<string, EffectJournalEntry> = {};
  #steps: Record<string, unknown> = {};
  #writeTail: Promise<void> = Promise.resolve();

  public constructor(options: DurableEffectJournalOptions) {
    this.#runId = assertValidRunId(options.runId);
    this.#backend = options.backend;
    this.#restartLimit = options.restartLimit ?? DEFAULT_RESTART_LIMIT;
    this.#now = options.now ?? Date.now;
  }

  public async load(): Promise<void> {
    const loaded = await this.#backend.loadEffects?.(this.#runId);
    if (loaded !== undefined) {
      this.#entries = { ...loaded.entries };
      this.#steps = { ...loaded.steps };
    }
  }

  public async flush(): Promise<void> {
    await this.#writeTail;
  }

  public snapshot(): EffectJournalState {
    return { version: 1, entries: { ...this.#entries }, steps: { ...this.#steps } };
  }

  public async runLogic(
    effectKey: string,
    actor: AnyActor,
    exec: () => PromiseLike<unknown>,
    resolution?: EffectPolicyResolution,
  ): Promise<unknown> {
    const existing = this.#entries[effectKey];
    if (existing?.status === 'committed') {
      return existing.output;
    }
    if (existing?.status === 'in_flight') {
      return this.#recoverInFlight(existing, actor, exec, resolution);
    }
    await this.#persist(makeFreshEntry(effectKey, resolution?.policy ?? 'unsafe', this.#now));
    return this.#executeWithCapture(effectKey, actor, exec);
  }

  public async runStep<TOutput>(
    stepKey: string,
    exec: () => TOutput | PromiseLike<TOutput>,
  ): Promise<TOutput> {
    if (Object.hasOwn(this.#steps, stepKey)) {
      return this.#steps[stepKey] as TOutput;
    }
    const result = await exec();
    if (!Object.hasOwn(this.#steps, stepKey)) {
      this.#steps[stepKey] = result;
      await this.#persist();
    }
    return this.#steps[stepKey] as TOutput;
  }

  public async executeAction(
    actionKey: string,
    exec: () => void | PromiseLike<void>,
  ): Promise<void> {
    if (this.#entries[actionKey]?.status === 'committed') {
      return;
    }
    await exec();
    const fresh = makeFreshEntry(actionKey, 'unsafe', this.#now);
    await this.#persist(patchEntry(fresh, { status: 'committed' }, this.#now));
  }

  async #recoverInFlight(
    existing: EffectJournalEntry,
    actor: AnyActor,
    exec: () => PromiseLike<unknown>,
    resolution?: EffectPolicyResolution,
  ): Promise<unknown> {
    const currentPolicy: EffectReplayPolicy = resolution?.policy ?? 'unsafe';
    if (existing.recordedPolicy !== 'safe' || currentPolicy !== 'safe') {
      return this.#handleInterrupted(existing, actor, 'interrupted', resolution);
    }
    if (existing.attempts >= this.#restartLimit) {
      return this.#handleInterrupted(existing, actor, 'restart_limit', resolution);
    }
    await this.#persist(patchEntry(existing, { attempts: existing.attempts + 1 }, this.#now));
    return this.#executeWithCapture(existing.key, actor, exec);
  }

  async #handleInterrupted(
    entry: EffectJournalEntry,
    actor: AnyActor,
    reason: EffectInterruptionReason,
    resolution?: EffectPolicyResolution,
  ): Promise<unknown> {
    const { key: effectKey, attempts, partialOutput } = entry;
    if (resolution?.formatInterrupted !== undefined) {
      const ctx = { actor, effectKey, reason, attempts, partialOutput };
      const output = resolution.formatInterrupted(ctx);
      await this.#persist(patchEntry(entry, { status: 'committed', output }, this.#now));
      return output;
    }
    const error = new DurableEffectInterruptedError({ reason, effectKey, attempts, partialOutput });
    await this.#persist(patchEntry(entry, { status: 'failed', error: error.message }, this.#now));
    throw error;
  }

  async #executeWithCapture(
    effectKey: string,
    actor: AnyActor,
    exec: () => PromiseLike<unknown>,
  ): Promise<unknown> {
    const getCur = (): EffectJournalEntry | undefined => this.#entries[effectKey];
    const save = (e: EffectJournalEntry): Promise<void> => this.#persist(e);
    const unsubscribe = watchChunks(actor, getCur, save, this.#now);
    try {
      const output = await exec();
      await settleIfPresent(getCur(), { status: 'committed', output }, save, this.#now);
      return output;
    } catch (error: unknown) {
      const patch = { status: 'failed' as const, error: toErrorMessage(error) };
      await settleIfPresent(getCur(), patch, save, this.#now);
      throw error;
    } finally {
      unsubscribe();
    }
  }

  #persist(entry?: EffectJournalEntry): Promise<void> {
    if (entry !== undefined) {
      this.#entries[entry.key] = entry;
    }
    const save = this.#backend.saveEffects;
    if (save === undefined) {
      return Promise.resolve();
    }
    const state = this.snapshot();
    const runWrite = (): Promise<void> => save.call(this.#backend, this.#runId, state);
    const next = this.#writeTail.then(runWrite, runWrite);
    this.#writeTail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
