import { readFile } from 'node:fs/promises';
import type { EffectJournalEntry, EffectJournalState, StoredCheckpoint } from '@zf/durable';
import type { EffectSummary } from './runs-reader.ts';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readInterruptionReason = (
  entry: EffectJournalEntry,
): 'interrupted' | 'restart_limit' | undefined => {
  if (isRecord(entry.output)) {
    const outcome = entry.output['outcome'];
    if (outcome === 'interrupted' || outcome === 'restart_limit') {
      return outcome;
    }
  }
  if (entry.error?.includes('restart limit')) {
    return 'restart_limit';
  }
  return entry.error?.includes('interrupted') ? 'interrupted' : undefined;
};

export const summarizeEffects = (
  state: EffectJournalState | undefined,
): readonly EffectSummary[] => {
  if (state === undefined) {
    return [];
  }
  return Object.values(state.entries)
    .sort((left, right) => left.key.localeCompare(right.key))
    .map((entry) => {
      const interruptionReason = readInterruptionReason(entry);
      return {
        effectKey: entry.key,
        status: entry.status,
        replayPolicy: entry.recordedPolicy,
        attempts: entry.attempts,
        ...(interruptionReason !== undefined ? { interruptionReason } : {}),
        ...(entry.error !== undefined ? { error: entry.error } : {}),
      };
    });
};

export const readSnapshotFields = (
  checkpoint: StoredCheckpoint | undefined,
): { readonly status: string; readonly value: unknown } => {
  const snapshot: unknown = checkpoint?.checkpoint.snapshot;
  if (!isRecord(snapshot)) {
    return { status: 'unknown', value: null };
  }
  const status = typeof snapshot['status'] === 'string' ? snapshot['status'] : 'unknown';
  return { status, value: snapshot['value'] ?? null };
};

export const readTraceFile = async (filePath: string): Promise<string | undefined> => {
  try {
    return await readFile(filePath, 'utf8');
  } catch (error: unknown) {
    if (isRecord(error) && error['code'] === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

export const parseTraceLines = (raw: string | undefined): readonly unknown[] => {
  if (raw === undefined) {
    return [];
  }
  const events: unknown[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // Skip malformed JSONL lines cleanly.
    }
  }
  return events;
};

export const readRevision = (checkpoint: StoredCheckpoint | undefined): string | undefined => {
  const snapshot: unknown = checkpoint?.checkpoint.snapshot;
  const context = isRecord(snapshot) ? snapshot['context'] : undefined;
  const value = isRecord(context) ? context['revision'] : undefined;
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
};
