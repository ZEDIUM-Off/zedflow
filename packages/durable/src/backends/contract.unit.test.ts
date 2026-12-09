import { describe, expect, test } from 'vite-plus/test';
import {
  type EffectJournalEvent,
  type RequestAdmissionRecord,
  type RequestAdmissionResult,
  type RunLockHandle,
  type RunTreeUsageSummary,
  type RunUsageSummary,
  type StoredCheckpoint,
  isRequestAdmissionRecord,
  isRunUsageSummary,
  isStoredCheckpoint,
} from './contract.ts';

const validRecord = (): StoredCheckpoint => ({
  runId: 'run-1',
  machineId: 'workflow',
  machineVersion: '1.0.0',
  savedAt: '2026-11-26T00:00:00.000Z',
  checkpoint: {
    snapshot: { status: 'active', output: undefined, error: undefined },
    nextTransitionIndex: 2,
    inbox: [
      {
        event: { type: 'PING' },
        source: { '@actor': 'workflow/child:0' },
      },
    ],
  },
});

describe('isStoredCheckpoint', () => {
  test('accepts valid stored checkpoint records with and without optional fields', () => {
    expect(isStoredCheckpoint(validRecord())).toBe(true);
    expect(
      isStoredCheckpoint({
        runId: 'run-2',
        machineId: 'workflow',
        savedAt: '2026-11-26T00:00:00.000Z',
        checkpoint: {
          snapshot: { status: 'done', output: { ok: true }, error: undefined },
          nextTransitionIndex: 0,
          inbox: [{ event: { type: 'NO_SOURCE' }, source: undefined }],
        },
      }),
    ).toBe(true);
  });

  test('rejects malformed checkpoint structures and invalid runIds', () => {
    const base = validRecord();
    expect(isStoredCheckpoint(null)).toBe(false);
    expect(isStoredCheckpoint([])).toBe(false);
    expect(isStoredCheckpoint({ ...base, runId: '../escape' })).toBe(false);
    expect(isStoredCheckpoint({ ...base, machineId: '' })).toBe(false);
    expect(isStoredCheckpoint({ ...base, machineVersion: 42 })).toBe(false);
    expect(
      isStoredCheckpoint({
        ...base,
        checkpoint: { ...base.checkpoint, nextTransitionIndex: -1 },
      }),
    ).toBe(false);
    expect(
      isStoredCheckpoint({
        ...base,
        checkpoint: { ...base.checkpoint, snapshot: { status: 'unknown' } },
      }),
    ).toBe(false);
    expect(
      isStoredCheckpoint({
        ...base,
        checkpoint: { ...base.checkpoint, inbox: [{ event: { missingType: true } }] },
      }),
    ).toBe(false);
  });
});

describe('storage contract guards', () => {
  test('validates RunUsageSummary and tree usage contract types', () => {
    const usage: RunUsageSummary = {
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      costUsd: 0.0025,
    };
    const tree: RunTreeUsageSummary = {
      selfUsage: usage,
      childrenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
      totalUsage: usage,
    };
    expect(isRunUsageSummary(tree.selfUsage)).toBe(true);
    expect(isRunUsageSummary({ ...usage, inputTokens: -1 })).toBe(false);
    expect(isRunUsageSummary({ ...usage, outputTokens: 1.5 })).toBe(false);
    expect(isRunUsageSummary({ ...usage, costUsd: Number.NaN })).toBe(false);
    expect(isRunUsageSummary({ ...usage, costUsd: -0.01 })).toBe(false);
    expect(isRunUsageSummary(null)).toBe(false);
  });

  test('validates RequestAdmissionRecord, RequestAdmissionResult, and RunLockHandle shapes', () => {
    const record: RequestAdmissionRecord = {
      requestId: 'req-1',
      runId: 'run-1',
      kind: 'start',
      admittedAt: '2026-11-26T00:00:00.000Z',
    };
    const result: RequestAdmissionResult = { admitted: true, record };
    const lockHandle: RunLockHandle = async () => undefined;
    const stepEvent: EffectJournalEvent = { kind: 'step', key: 's1', value: 42 };
    expect(isRequestAdmissionRecord(result.record)).toBe(true);
    expect(typeof lockHandle).toBe('function');
    expect(stepEvent.kind).toBe('step');
    expect(isRequestAdmissionRecord({ ...record, kind: 'send' })).toBe(true);
    expect(isRequestAdmissionRecord({ ...record, kind: 'other' })).toBe(false);
    expect(isRequestAdmissionRecord({ ...record, runId: '../bad' })).toBe(false);
    expect(isRequestAdmissionRecord({ ...record, requestId: '' })).toBe(false);
    expect(isRequestAdmissionRecord(null)).toBe(false);
  });
});
