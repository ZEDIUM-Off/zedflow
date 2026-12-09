import type { DurableCheckpoint, DurableInboxEntry } from 'xstate/durable';
import { isValidRunId } from './layout.ts';

export type EffectReplayPolicy = 'safe' | 'unsafe';

export interface EffectJournalEntry {
  readonly key: string;
  readonly status: 'in_flight' | 'committed' | 'failed';
  readonly recordedPolicy: EffectReplayPolicy;
  readonly attempts: number;
  readonly partialOutput: string;
  readonly output?: unknown;
  readonly error?: string;
  readonly updatedAt: string;
}

export interface EffectEntryJournalEvent {
  readonly kind: 'entry';
  readonly entry: EffectJournalEntry;
}

export interface EffectStepJournalEvent {
  readonly kind: 'step';
  readonly key: string;
  readonly value: unknown;
}

export type EffectJournalEvent = EffectEntryJournalEvent | EffectStepJournalEvent;

export interface EffectJournalState {
  readonly version: 1;
  readonly entries: Readonly<Record<string, EffectJournalEntry>>;
  readonly steps: Readonly<Record<string, unknown>>;
}

export interface RunUsageSummary {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly costUsd: number;
}

export interface RunTreeUsageSummary {
  readonly selfUsage: RunUsageSummary;
  readonly childrenUsage: RunUsageSummary;
  readonly totalUsage: RunUsageSummary;
}

export interface RequestAdmissionRecord {
  readonly requestId: string;
  readonly runId: string;
  readonly kind: 'start' | 'send';
  readonly admittedAt: string;
}

export interface RequestAdmissionResult {
  readonly admitted: boolean;
  readonly record: RequestAdmissionRecord;
}

export type RunLockHandle = () => Promise<void>;

export interface StoredCheckpoint {
  readonly runId: string;
  readonly machineId: string;
  readonly machineVersion?: string;
  readonly savedAt: string;
  readonly checkpoint: DurableCheckpoint;
}

export interface CheckpointBackend {
  readonly kind: 'fs' | 'memory';
  readonly load: (runId: string) => Promise<StoredCheckpoint | undefined>;
  readonly save: (record: StoredCheckpoint) => Promise<void>;
  readonly list: () => Promise<readonly string[]>;
  readonly delete: (runId: string) => Promise<boolean>;
  readonly loadEffects: (runId: string) => Promise<EffectJournalState | undefined>;
  // Repair requires the run session lock; loadEffects must remain read-only.
  readonly repairEffects: (runId: string) => Promise<void>;
  readonly appendEffectEvent: (runId: string, event: EffectJournalEvent) => Promise<void>;
  readonly loadRequest?: (scopeKey: string) => Promise<RequestAdmissionRecord | undefined>;
  readonly admitRequest: (
    scopeKey: string,
    record: RequestAdmissionRecord,
  ) => Promise<RequestAdmissionResult>;
  readonly acquireRunLock: (runId: string) => Promise<RunLockHandle>;
}

const validSnapshotStatuses = new Set<unknown>(['active', 'done', 'error', 'stopped']);
const validAdmissionKinds = new Set<unknown>(['start', 'send']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isInboxEntry = (value: unknown): value is DurableInboxEntry => {
  if (!isRecord(value)) {
    return false;
  }
  const event = value['event'];
  const source = value['source'];
  if (!isRecord(event) || typeof event['type'] !== 'string') {
    return false;
  }
  if (source === undefined) {
    return true;
  }
  if (!isRecord(source) || typeof source['@actor'] !== 'string') {
    return false;
  }
  return source['incarnation'] === undefined || typeof source['incarnation'] === 'string';
};

const isDurableCheckpoint = (value: unknown): value is DurableCheckpoint => {
  if (!isRecord(value)) {
    return false;
  }
  const snap = value['snapshot'];
  const inbox = value['inbox'];
  return (
    isRecord(snap) &&
    validSnapshotStatuses.has(snap['status']) &&
    isNonNegativeInt(value['nextTransitionIndex']) &&
    Array.isArray(inbox) &&
    inbox.every(isInboxEntry)
  );
};

export const isStoredCheckpoint = (value: unknown): value is StoredCheckpoint => {
  if (!isRecord(value)) {
    return false;
  }
  const runId = value['runId'];
  const version = value['machineVersion'];
  const validRun = typeof runId === 'string' && isValidRunId(runId);
  const validVersion = version === undefined || typeof version === 'string';
  return (
    validRun &&
    isNonEmptyString(value['machineId']) &&
    validVersion &&
    isNonEmptyString(value['savedAt']) &&
    isDurableCheckpoint(value['checkpoint'])
  );
};

export const isRunUsageSummary = (value: unknown): value is RunUsageSummary => {
  if (!isRecord(value)) {
    return false;
  }
  const cost = value['costUsd'];
  return (
    isNonNegativeInt(value['inputTokens']) &&
    isNonNegativeInt(value['outputTokens']) &&
    isNonNegativeInt(value['totalTokens']) &&
    typeof cost === 'number' &&
    Number.isFinite(cost) &&
    cost >= 0
  );
};

export const isRequestAdmissionRecord = (value: unknown): value is RequestAdmissionRecord => {
  if (!isRecord(value)) {
    return false;
  }
  const runId = value['runId'];
  return (
    isNonEmptyString(value['requestId']) &&
    typeof runId === 'string' &&
    isValidRunId(runId) &&
    validAdmissionKinds.has(value['kind']) &&
    isNonEmptyString(value['admittedAt'])
  );
};
