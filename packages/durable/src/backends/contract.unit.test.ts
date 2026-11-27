import { describe, expect, test } from 'vite-plus/test';
import { type StoredCheckpoint, isStoredCheckpoint } from './contract.ts';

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
