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

export interface EffectJournalState {
  readonly version: 1;
  readonly entries: Readonly<Record<string, EffectJournalEntry>>;
  readonly steps: Readonly<Record<string, unknown>>;
}

export interface RequestAdmissionRecord {
  readonly requestId: string;
  readonly runId: string;
  readonly kind: 'start' | 'send';
  readonly admittedAt: string;
}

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
  readonly loadEffects?: (runId: string) => Promise<EffectJournalState | undefined>;
  readonly saveEffects?: (runId: string, state: EffectJournalState) => Promise<void>;
  readonly loadRequest?: (scopeKey: string) => Promise<RequestAdmissionRecord | undefined>;
  readonly saveRequest?: (scopeKey: string, record: RequestAdmissionRecord) => Promise<void>;
}

const validSnapshotStatuses = new Set(['active', 'done', 'error', 'stopped']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isSerializedActorRef = (value: unknown): boolean => {
  if (!isRecord(value) || typeof value['@actor'] !== 'string') {
    return false;
  }
  const incarnation = value['incarnation'];
  return incarnation === undefined || typeof incarnation === 'string';
};

const isInboxEntry = (value: unknown): value is DurableInboxEntry => {
  if (!isRecord(value)) {
    return false;
  }
  const event = value['event'];
  const source = value['source'];
  const validEvent = isRecord(event) && typeof event['type'] === 'string';
  return validEvent && (source === undefined || isSerializedActorRef(source));
};

const isValidSnapshot = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value['status'] === 'string' &&
  validSnapshotStatuses.has(value['status']);

const isDurableCheckpoint = (value: unknown): value is DurableCheckpoint => {
  if (!isRecord(value)) {
    return false;
  }
  const inbox = value['inbox'];
  return (
    isValidSnapshot(value['snapshot']) &&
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
