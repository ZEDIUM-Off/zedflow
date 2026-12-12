import type { AnyActor } from 'xstate';
import type {
  CheckpointBackend,
  EffectJournalEntry,
  EffectJournalEvent,
  EffectJournalState,
  EffectReplayPolicy,
} from '../backends/contract.ts';
import { assertValidRunId } from '../backends/layout.ts';
import {
  type PartialFlusher,
  createPartialFlusher,
  committableError,
  resolveOccurrenceKey,
  settleInterruptedEntry,
  settleIfPresent,
} from './effect-journal-helpers.ts';
import {
  type EffectPolicyResolution,
  makeFreshEntry,
  patchEntry,
  subscribeToolOutput,
} from './effect-policy.ts';

import { EffectJournalWriter } from './effect-journal-writer.ts';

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

export class DurableEffectJournal {
  readonly #runId: string;
  readonly #backend: CheckpointBackend;
  readonly #restartLimit: number;
  readonly #now: () => number;
  readonly #partialFlusher: PartialFlusher;
  #entries: Record<string, EffectJournalEntry> = {};
  #steps: Record<string, unknown> = {};
  readonly #writer: EffectJournalWriter;

  public constructor(options: DurableEffectJournalOptions) {
    this.#runId = assertValidRunId(options.runId);
    this.#backend = options.backend;
    this.#writer = new EffectJournalWriter(options.backend, this.#runId);
    this.#restartLimit = options.restartLimit ?? DEFAULT_RESTART_LIMIT;
    this.#now = options.now ?? Date.now;
    const delayMs = options.persistWithinMs ?? DEFAULT_PERSIST_WITHIN_MS;
    this.#partialFlusher = createPartialFlusher(delayMs, () => this.flush());
  }

  public async load(): Promise<void> {
    await this.#backend.repairEffects(this.#runId);
    const loaded = await this.#backend.loadEffects(this.#runId);
    if (loaded !== undefined) {
      this.#entries = { ...loaded.entries };
      this.#steps = { ...loaded.steps };
    }
  }

  /** Closing fences late effect/output writes before the owning run releases its lock. */
  public async flush(options: { readonly close?: boolean } = {}): Promise<void> {
    const writes: Promise<void>[] = [];
    for (const key of this.#partialFlusher.drain()) {
      if (this.#entries[key] !== undefined) {
        writes.push(this.#persist({ kind: 'entry', entry: this.#entries[key] }));
      }
    }
    writes.push(options.close === true ? this.#writer.close() : this.#writer.flush());
    await Promise.all(writes);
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
    const entry = makeFreshEntry(effectKey, resolution?.policy ?? 'unsafe', this.#now);
    await this.#persist({ kind: 'entry', entry });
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
      await this.#persist({ kind: 'step', key: stepKey, value: result });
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
    await this.#persist({ kind: 'entry', entry: { ...fresh, status: 'committed' } });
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
      const save = (e: EffectJournalEntry): Promise<void> =>
        this.#persist({ kind: 'entry', entry: e });
      return settleInterruptedEntry(input, save, this.#now);
    }
    const entry = patchEntry(existing, { attempts: existing.attempts + 1 }, this.#now);
    await this.#persist({ kind: 'entry', entry });
    return this.#executeWithCapture(existing.key, actor, async () => {
      const output = await exec();
      return resolution?.formatResumed?.(output, existing.partialOutput) ?? output;
    });
  }

  async #executeWithCapture(
    effectKey: string,
    actor: AnyActor,
    exec: () => PromiseLike<unknown>,
  ): Promise<unknown> {
    const getCur = (): EffectJournalEntry | undefined => this.#entries[effectKey];
    const save = (entry: EffectJournalEntry): Promise<void> =>
      this.#persist({ kind: 'entry', entry });
    const unsubscribe = subscribeToolOutput(actor, (chunk) => {
      const cur = getCur();
      if (cur?.status === 'in_flight' && !this.#writer.isClosed) {
        const partialOutput = `${cur.partialOutput}${chunk}`;
        this.#entries[effectKey] = patchEntry(cur, { partialOutput }, this.#now);
        this.#partialFlusher.schedule(effectKey);
      }
    });
    try {
      const output = await exec();
      await settleIfPresent(getCur(), { status: 'committed', output }, save, this.#now);
      return output;
    } catch (error: unknown) {
      const msg = committableError(error);
      await settleIfPresent(getCur(), { status: 'failed', error: msg }, save, this.#now);
      throw error;
    } finally {
      unsubscribe();
    }
  }

  #persist(event: EffectJournalEvent): Promise<void> {
    if (this.#writer.isClosed) {
      return Promise.resolve();
    }
    if (event.kind === 'entry') {
      this.#entries[event.entry.key] = event.entry;
      this.#partialFlusher.clear(event.entry.key);
    }
    return this.#writer.append(event);
  }
}
