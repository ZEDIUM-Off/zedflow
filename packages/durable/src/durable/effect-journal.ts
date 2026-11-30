import type { AnyActor } from 'xstate';
import type {
  CheckpointBackend,
  EffectJournalEntry,
  EffectJournalState,
  EffectReplayPolicy,
} from '../backends/contract.ts';
import { assertValidRunId } from '../backends/layout.ts';
import {
  type PartialFlusher,
  createPartialFlusher,
  resolveOccurrenceKey,
  settleInterruptedEntry,
} from './effect-journal-helpers.ts';
import {
  type EffectPolicyResolution,
  makeFreshEntry,
  patchEntry,
  subscribeToolOutput,
} from './effect-policy.ts';

export {
  DurableEffectInterruptedError,
  computeEffectKey,
  resolvePolicyForActor,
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
  readonly persistWithinMs?: number;
  readonly now?: () => number;
}

const DEFAULT_RESTART_LIMIT = 5;
const DEFAULT_PERSIST_WITHIN_MS = 1_000;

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
  readonly #partialFlusher: PartialFlusher;
  #entries: Record<string, EffectJournalEntry> = {};
  #steps: Record<string, unknown> = {};
  #writeTail: Promise<void> = Promise.resolve();

  public constructor(options: DurableEffectJournalOptions) {
    this.#runId = assertValidRunId(options.runId);
    this.#backend = options.backend;
    this.#restartLimit = options.restartLimit ?? DEFAULT_RESTART_LIMIT;
    this.#now = options.now ?? Date.now;
    const delayMs = options.persistWithinMs ?? DEFAULT_PERSIST_WITHIN_MS;
    this.#partialFlusher = createPartialFlusher(delayMs, () => this.#persist());
  }

  public async load(): Promise<void> {
    const loaded = await this.#backend.loadEffects?.(this.#runId);
    if (loaded !== undefined) {
      this.#entries = { ...loaded.entries };
      this.#steps = { ...loaded.steps };
    }
  }

  public async flush(): Promise<void> {
    if (this.#partialFlusher.isDirty()) {
      await this.#persist();
    } else {
      this.#partialFlusher.clear();
    }
    await this.#writeTail;
  }

  public snapshot(): EffectJournalState {
    return { version: 1, entries: { ...this.#entries }, steps: { ...this.#steps } };
  }

  public resolveLogicKey(baseKey: string, restoring: boolean): string {
    return resolveOccurrenceKey(this.#entries, baseKey, restoring);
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
    const reason =
      existing.recordedPolicy !== 'safe' || currentPolicy !== 'safe'
        ? ('interrupted' as const)
        : existing.attempts >= this.#restartLimit
          ? ('restart_limit' as const)
          : undefined;
    if (reason !== undefined) {
      const input = { entry: existing, actor, reason, ...(resolution ? { resolution } : {}) };
      return settleInterruptedEntry(input, (next) => this.#persist(next), this.#now);
    }
    await this.#persist(patchEntry(existing, { attempts: existing.attempts + 1 }, this.#now));
    return this.#executeWithCapture(existing.key, actor, exec);
  }

  async #executeWithCapture(
    effectKey: string,
    actor: AnyActor,
    exec: () => PromiseLike<unknown>,
  ): Promise<unknown> {
    const getCur = (): EffectJournalEntry | undefined => this.#entries[effectKey];
    const save = (e: EffectJournalEntry): Promise<void> => this.#persist(e);
    const unsubscribe = subscribeToolOutput(actor, (chunk) => {
      const cur = getCur();
      if (cur?.status === 'in_flight') {
        const next = patchEntry(cur, { partialOutput: `${cur.partialOutput}${chunk}` }, this.#now);
        this.#entries[effectKey] = next;
        this.#partialFlusher.schedule();
      }
    });
    try {
      const output = await exec();
      await settleIfPresent(getCur(), { status: 'committed', output }, save, this.#now);
      return output;
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      await settleIfPresent(getCur(), { status: 'failed', error: msg }, save, this.#now);
      throw error;
    } finally {
      unsubscribe();
    }
  }

  #persist(entry?: EffectJournalEntry): Promise<void> {
    this.#partialFlusher.clear();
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
