import type { AnyActor } from 'xstate';
import type { EffectJournalEntry } from '../backends/contract.ts';
import {
  DurableEffectInterruptedError,
  type EffectInterruptionReason,
  type EffectPolicyResolution,
  patchEntry,
} from './effect-policy.ts';

export interface PartialFlusher {
  readonly schedule: (key?: string) => void;
  readonly clear: (key?: string) => void;
  readonly drain: () => readonly string[];
  readonly isDirty: () => boolean;
}

class PartialFlusherController implements PartialFlusher {
  readonly #delayMs: number;
  readonly #flushNow: () => Promise<void>;
  readonly #dirtyKeys = new Set<string>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #dirty = false;

  public constructor(delayMs: number, flushNow: () => Promise<void>) {
    this.#delayMs = delayMs;
    this.#flushNow = flushNow;
  }

  public isDirty(): boolean {
    return this.#dirty || this.#dirtyKeys.size > 0;
  }

  public clear(key?: string): void {
    if (key !== undefined) {
      this.#dirtyKeys.delete(key);
      if (this.#dirtyKeys.size > 0) {
        return;
      }
    } else {
      this.#dirtyKeys.clear();
    }
    if (this.#timer !== undefined) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    this.#dirty = false;
  }

  public drain(): readonly string[] {
    const keys = [...this.#dirtyKeys];
    this.clear();
    return keys;
  }

  public schedule(key?: string): void {
    if (key !== undefined) {
      this.#dirtyKeys.add(key);
    }
    if (this.#delayMs <= 0) {
      void this.#flushNow().catch(() => undefined);
      return;
    }
    this.#dirty = true;
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      if (this.#dirty) {
        void this.#flushNow().catch(() => undefined);
      }
    }, this.#delayMs);
    this.#timer.unref?.();
  }
}

export const createPartialFlusher = (
  delayMs: number,
  flushNow: () => Promise<void>,
): PartialFlusher => new PartialFlusherController(delayMs, flushNow);

const parseOccurrence = (key: string, baseKey: string): number | undefined => {
  if (key === baseKey) {
    return 0;
  }
  const prefix = `${baseKey}#`;
  if (!key.startsWith(prefix)) {
    return undefined;
  }
  const parsed = Number.parseInt(key.slice(prefix.length), 10);
  return Number.isInteger(parsed) && parsed > 0 && `${prefix}${String(parsed)}` === key
    ? parsed
    : undefined;
};

export const resolveOccurrenceKey = (
  entries: Record<string, EffectJournalEntry>,
  baseKey: string,
  restoring: boolean,
): string => {
  let latest: { index: number; key: string; entry: EffectJournalEntry } | undefined;
  for (const [key, entry] of Object.entries(entries)) {
    const index = parseOccurrence(key, baseKey);
    if (index !== undefined && (latest === undefined || index > latest.index)) {
      latest = { index, key, entry };
    }
  }
  if (latest === undefined) {
    return baseKey;
  }
  return restoring || latest.entry.status === 'in_flight'
    ? latest.key
    : `${baseKey}#${String(latest.index + 1)}`;
};

export interface InterruptionSettlement {
  readonly entry: EffectJournalEntry;
  readonly actor: AnyActor;
  readonly reason: EffectInterruptionReason;
  readonly resolution?: EffectPolicyResolution;
}

export const settleInterruptedEntry = async (
  input: InterruptionSettlement,
  persist: (next: EffectJournalEntry) => Promise<void>,
  now: () => number,
): Promise<unknown> => {
  const ctx = {
    actor: input.actor,
    effectKey: input.entry.key,
    reason: input.reason,
    attempts: input.entry.attempts,
    partialOutput: input.entry.partialOutput,
  };
  if (input.resolution?.formatInterrupted !== undefined) {
    const output = input.resolution.formatInterrupted(ctx);
    await persist(patchEntry(input.entry, { status: 'committed', output }, now));
    return output;
  }
  const error = new DurableEffectInterruptedError(ctx);
  await persist(patchEntry(input.entry, { status: 'failed', error: error.message }, now));
  throw error;
};

export const settleIfPresent = async (
  entry: EffectJournalEntry | undefined,
  patch: Partial<EffectJournalEntry>,
  persist: (next: EffectJournalEntry) => Promise<void>,
  now: () => number,
): Promise<void> => {
  if (entry !== undefined) {
    await persist(patchEntry(entry, patch, now));
  }
};

// A stopped async actor has no committed result. Leave the effect in flight for recovery.
export const committableError = (error: unknown): string => {
  if (error instanceof DOMException && error.name === 'AbortError') {
    throw error;
  }
  return error instanceof Error ? error.message : String(error);
};
