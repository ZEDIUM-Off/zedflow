import { describe, expect, test } from 'vite-plus/test';
import type { StoredCheckpoint } from './contract.ts';
import { MemoryCheckpointBackend } from './memory-backend.ts';

const makeCheckpoint = (runId: string, nextTransitionIndex = 1): StoredCheckpoint => ({
  runId,
  machineId: 'counter',
  savedAt: '2026-11-26T00:00:00.000Z',
  checkpoint: {
    snapshot: { status: 'active', output: undefined, error: undefined },
    nextTransitionIndex,
    inbox: [{ event: { type: 'INC', meta: { count: 1 } }, source: undefined }],
  },
});

describe('MemoryCheckpointBackend', () => {
  test('saves, loads, lists, and deletes checkpoints', async () => {
    const backend = new MemoryCheckpointBackend();
    expect(backend.kind).toBe('memory');
    expect(await backend.load('run-1')).toBeUndefined();

    await backend.save(makeCheckpoint('run-b'));
    await backend.save(makeCheckpoint('run-a'));

    expect(await backend.list()).toEqual(['run-a', 'run-b']);
    const loaded = await backend.load('run-a');
    expect(loaded?.runId).toBe('run-a');

    expect(await backend.delete('run-a')).toBe(true);
    expect(await backend.delete('run-a')).toBe(false);
    expect(await backend.list()).toEqual(['run-b']);
  });

  test('clones checkpoints on save and load to prevent in-place mutation', async () => {
    const backend = new MemoryCheckpointBackend();
    const record = makeCheckpoint('run-clone');
    await backend.save(record);

    const firstEvent = record.checkpoint.inbox[0]?.event as Record<string, unknown>;
    firstEvent['type'] = 'MUTATED_AFTER_SAVE';

    const loadedFirst = await backend.load('run-clone');
    expect(loadedFirst?.checkpoint.inbox[0]?.event.type).toBe('INC');

    const loadedEvent = loadedFirst?.checkpoint.inbox[0]?.event as Record<string, unknown>;
    loadedEvent['type'] = 'MUTATED_AFTER_LOAD';

    const loadedSecond = await backend.load('run-clone');
    expect(loadedSecond?.checkpoint.inbox[0]?.event.type).toBe('INC');
  });

  test('rejects invalid runId', async () => {
    const backend = new MemoryCheckpointBackend();
    await expect(backend.load('../escape')).rejects.toThrow(/Invalid runId/);
    await expect(backend.delete('../escape')).rejects.toThrow(/Invalid runId/);
  });
});
