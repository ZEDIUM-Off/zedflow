import type { AnyActor } from 'xstate';
import type { EffectJournalEntry } from '../backends/contract.ts';
import {
  DurableEffectInterruptedError,
  type EffectInterruptionReason,
  type EffectPolicyResolution,
  patchEntry,
} from './effect-policy.ts';

export interface PartialFlusher {
  readonly schedule: () => void;
  readonly clear: () => void;
  readonly isDirty: () => boolean;
}

export const createPartialFlusher = (
  delayMs: number,
  flushNow: () => Promise<void>,
): PartialFlusher => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  const clear = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    dirty = false;
  };
  const schedule = (): void => {
    if (delayMs <= 0) {
      void flushNow().catch(() => undefined);
      return;
    }
    dirty = true;
    timer ??= setTimeout(() => {
      timer = undefined;
      if (dirty) {
        void flushNow().catch(() => undefined);
      }
    }, delayMs);
    timer.unref?.();
  };
  return { schedule, clear, isDirty: () => dirty };
};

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
