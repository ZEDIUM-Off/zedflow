import { describe, expect, test } from 'vite-plus/test';
import type { RequestAdmissionRecord, StoredCheckpoint } from './contract.ts';
import { MemoryCheckpointBackend, openMemoryBackend } from './memory-backend.ts';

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
    await expect(backend.acquireRunLock('../escape')).rejects.toThrow(/Invalid runId/);
    await expect(backend.repairEffects('../escape')).rejects.toThrow(/Invalid runId/);
  });

  test('appends and clones effect journal events and admits requests atomically', async () => {
    const backend = openMemoryBackend();
    expect(await backend.loadEffects('run-1')).toBeUndefined();
    expect(await backend.loadRequest('start:req-1')).toBeUndefined();
    await expect(backend.loadRequest('')).rejects.toThrow(/scopeKey/);

    const stepValue = { value: 1 };
    await backend.appendEffectEvent('run-1', { kind: 'step', key: 'stepA', value: stepValue });
    stepValue.value = 999;
    await backend.repairEffects('run-1');
    expect((await backend.loadEffects('run-1'))?.steps['stepA']).toEqual({ value: 1 });

    const contenders: RequestAdmissionRecord[] = [
      { requestId: 'req-1', runId: 'run-a', kind: 'start', admittedAt: '2026-11-27T00:00:00.000Z' },
      { requestId: 'req-1', runId: 'run-b', kind: 'start', admittedAt: '2026-11-27T00:00:01.000Z' },
      { requestId: 'req-1', runId: 'run-c', kind: 'start', admittedAt: '2026-11-27T00:00:02.000Z' },
    ];
    const results = await Promise.all(
      contenders.map((record) => backend.admitRequest('start:req-1', record)),
    );
    expect(results.filter((res) => res.admitted)).toHaveLength(1);
    expect(results[0]?.admitted).toBe(true);
    expect(results[1]).toEqual({ admitted: false, record: contenders[0] });
    expect(results[2]).toEqual({ admitted: false, record: contenders[0] });
    expect(await backend.loadRequest('start:req-1')).toEqual(contenders[0]);
  });

  test('serializes concurrent acquireRunLock holders per runId without cross-run blocking', async () => {
    const backend = openMemoryBackend();
    const order: string[] = [];

    const releaseFirst = await backend.acquireRunLock('run-1');
    order.push('first-acquired');

    const releaseOther = await backend.acquireRunLock('run-2');
    order.push('other-acquired');
    await releaseOther();

    const secondPromise = backend.acquireRunLock('run-1').then(async (releaseSecond) => {
      order.push('second-acquired');
      await releaseSecond();
      await releaseSecond();
    });

    await Promise.resolve();
    expect(order).toEqual(['first-acquired', 'other-acquired']);

    order.push('first-releasing');
    await releaseFirst();
    await releaseFirst();
    await secondPromise;
    expect(order).toEqual([
      'first-acquired',
      'other-acquired',
      'first-releasing',
      'second-acquired',
    ]);
  });
});
