import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { RunIndex, type RunIndexEntry } from './run-index.ts';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-storage-index-'));
  tempDirs.push(dir);
  return dir;
};

const makeEntry = (
  overrides: Partial<RunIndexEntry> & { readonly runId: string },
): RunIndexEntry => ({
  machineId: 'worker',
  status: 'running',
  createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z',
  checkpointCount: 1,
  ...overrides,
});

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('RunIndex', () => {
  test('persists, filters, queries children, and deletes entries on disk', async () => {
    const dir = await makeTempDir();
    const filePath = join(dir, 'index.json');
    const index = new RunIndex({ filePath });

    await index.upsert(
      makeEntry({ runId: 'root-1', machineId: 'orchestrator', status: 'waiting' }),
    );
    await index.upsert(
      makeEntry({
        runId: 'child-1',
        machineId: 'subtask',
        parentRunId: 'root-1',
        status: 'done',
        createdAt: '2026-11-26T00:00:01.000Z',
      }),
    );
    await index.upsert(
      makeEntry({
        runId: 'child-2',
        machineId: 'subtask',
        parentRunId: 'root-1',
        status: 'running',
        createdAt: '2026-11-26T00:00:02.000Z',
      }),
    );

    const reloaded = new RunIndex({ filePath });
    expect((await reloaded.get('root-1'))?.status).toBe('waiting');
    expect((await reloaded.childrenOf('root-1')).map((entry) => entry.runId)).toEqual([
      'child-1',
      'child-2',
    ]);
    expect(
      (await reloaded.list({ machineId: 'subtask', status: 'done' })).map((e) => e.runId),
    ).toEqual(['child-1']);

    expect(await reloaded.delete('child-1')).toBe(true);
    expect(await reloaded.delete('child-1')).toBe(false);
    expect((await reloaded.childrenOf('root-1')).map((entry) => entry.runId)).toEqual(['child-2']);
  });

  test('supports pure in-memory mode without writing files', async () => {
    const index = new RunIndex();
    await index.upsert(makeEntry({ runId: 'mem-1', status: 'done' }));
    expect((await index.list({ status: 'done' })).map((entry) => entry.runId)).toEqual(['mem-1']);
    expect(await index.delete('mem-1')).toBe(true);
    expect(await index.get('mem-1')).toBeUndefined();
  });

  test('rejects corrupted persisted index files', async () => {
    const dir = await makeTempDir();
    const filePath = join(dir, 'index.json');
    await writeFile(filePath, JSON.stringify({ version: 99, entries: {} }), 'utf8');
    const index = new RunIndex({ filePath });

    await expect(index.list()).rejects.toThrow(/Invalid run index format/);
  });
});
