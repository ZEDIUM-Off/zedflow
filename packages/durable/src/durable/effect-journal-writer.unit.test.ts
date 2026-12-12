import { expect, test } from 'vite-plus/test';
import type { EffectJournalEvent } from '../backends/contract.ts';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { EffectJournalWriter } from './effect-journal-writer.ts';

test('EffectJournalWriter orders appends and flush waits for their completion', async () => {
  const backend = new MemoryCheckpointBackend();
  const appended: EffectJournalEvent[] = [];
  backend.appendEffectEvent = async (_runId, event) => {
    appended.push(event);
  };
  const writer = new EffectJournalWriter(backend, 'run');
  const first: EffectJournalEvent = { kind: 'step', key: 'first', value: 1 };
  const second: EffectJournalEvent = { kind: 'step', key: 'second', value: 2 };
  await Promise.all([writer.append(first), writer.append(second), writer.flush()]);
  expect(appended).toEqual([first, second]);
});

test('EffectJournalWriter makes append errors sticky and refuses subsequent writes', async () => {
  const backend = new MemoryCheckpointBackend();
  let writes = 0;
  backend.appendEffectEvent = async () => {
    writes += 1;
    throw new Error('disk full');
  };
  const writer = new EffectJournalWriter(backend, 'run');
  const event: EffectJournalEvent = { kind: 'step', key: 'key', value: 1 };
  await expect(writer.append(event)).rejects.toThrow('disk full');
  await expect(writer.append(event)).rejects.toThrow('disk full');
  await expect(writer.flush()).rejects.toThrow('disk full');
  expect(writes).toBe(1);
});

test('EffectJournalWriter closes synchronously, drains queued writes and fences later appends', async () => {
  const backend = new MemoryCheckpointBackend();
  const appended: string[] = [];
  const deferred: { release: () => void } = { release: () => undefined };
  const gate = new Promise<void>((resolve) => {
    deferred.release = resolve;
  });
  backend.appendEffectEvent = async (_runId, event) => {
    await gate;
    if (event.kind === 'step') {
      appended.push(event.key);
    }
  };
  const writer = new EffectJournalWriter(backend, 'close');
  const writing = writer.append({ kind: 'step', key: 'before', value: 1 });
  const closing = writer.close();
  expect(writer.isClosed).toBe(true);
  await writer.append({ kind: 'step', key: 'after', value: 2 });
  expect(appended).toEqual([]);
  deferred.release();
  await Promise.all([writing, closing]);
  expect(appended).toEqual(['before']);
});
