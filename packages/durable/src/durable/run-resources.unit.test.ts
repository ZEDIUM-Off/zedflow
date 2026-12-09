import { describe, expect, test } from 'vite-plus/test';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import {
  admitRequest,
  createDefaultIndex,
  resolveBackendLayout,
  resolveTraceSink,
} from './run-resources.ts';

describe('run resources', () => {
  test('uses atomic first-write-wins admission and keeps memory execution off disk', async () => {
    const backend = new MemoryCheckpointBackend();
    const first = await admitRequest(
      backend,
      'start:one',
      { requestId: 'one', runId: 'first', kind: 'start' },
      () => 1,
    );
    const duplicate = await admitRequest(
      backend,
      'start:one',
      { requestId: 'one', runId: 'second', kind: 'start' },
      () => 2,
    );
    expect(first.admitted).toBe(true);
    expect(duplicate).toEqual({ admitted: false, record: first.record });
    expect(resolveBackendLayout(backend)).toBeUndefined();
    expect(await createDefaultIndex(backend).list()).toEqual([]);
    expect(await resolveTraceSink('one', backend, Date.now).readAll()).toEqual([]);
  });
});
