import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { RunIndex, type RunIndexEntry } from './run-index.ts';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp(join('.artifacts', 'zf-storage-index-'));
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

const populateUsageTree = async (index: RunIndex): Promise<void> => {
  await index.upsert(
    makeEntry({
      runId: 'root',
      selfUsage: { inputTokens: 100, outputTokens: 50, totalTokens: 150, costUsd: 0.01 },
    }),
  );
  await index.upsert(
    makeEntry({
      runId: 'child-a',
      parentRunId: 'root',
      childActorId: 'a',
      selfUsage: { inputTokens: 200, outputTokens: 100, totalTokens: 300, costUsd: 0.02 },
    }),
  );
  await index.upsert(
    makeEntry({
      runId: 'grandchild-a1',
      parentRunId: 'child-a',
      childActorId: 'a1',
      selfUsage: { inputTokens: 50, outputTokens: 25, totalTokens: 75, costUsd: 0.005 },
    }),
  );
  await index.upsert(makeEntry({ runId: 'child-b', parentRunId: 'root', childActorId: 'b' }));
  await index.upsert(
    makeEntry({
      runId: 'grandchild-b1',
      parentRunId: 'child-b',
      childActorId: 'b1',
      selfUsage: { inputTokens: 40, outputTokens: 10, totalTokens: 50, costUsd: 0.002 },
    }),
  );
  await index.upsert(
    makeEntry({
      runId: 'unrelated',
      selfUsage: { inputTokens: 999, outputTokens: 999, totalTokens: 1998, costUsd: 9.99 },
    }),
  );
};

const populateFilterTree = async (index: RunIndex): Promise<void> => {
  await index.upsert(makeEntry({ runId: 'root-1', machineId: 'orchestrator', status: 'waiting' }));
  await index.upsert(
    makeEntry({
      runId: 'child-1',
      machineId: 'subtask',
      parentRunId: 'root-1',
      childActorId: 'researcher',
      status: 'done',
      createdAt: '2026-11-26T00:00:01.000Z',
      selfUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, costUsd: 0.001 },
    }),
  );
  await index.upsert(
    makeEntry({
      runId: 'child-2',
      machineId: 'subtask',
      parentRunId: 'root-1',
      childActorId: 'reviewer',
      status: 'running',
      createdAt: '2026-11-26T00:00:02.000Z',
    }),
  );
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('RunIndex', () => {
  test('persists per-run meta.json without global index or lock files and filters cleanly', async () => {
    const runsDir = await makeTempDir();
    await Promise.all(
      ['_requests', '.hidden', 'dir-without-meta'].map((name) =>
        mkdir(join(runsDir, name), { recursive: true }),
      ),
    );
    await writeFile(join(runsDir, 'stray.json'), '{}', 'utf8');

    const index = new RunIndex({ runsDir });
    await populateFilterTree(index);

    const topEntries = await readdir(runsDir);
    expect(topEntries).not.toContain('index.json');
    expect(topEntries.some((name) => name.endsWith('.lock'))).toBe(false);
    const metaRaw: unknown = JSON.parse(
      await readFile(join(runsDir, 'child-1', 'meta.json'), 'utf8'),
    );
    expect(metaRaw).toMatchObject({ childActorId: 'researcher' });

    const reloaded = new RunIndex({ runsDir });
    expect((await reloaded.get('root-1'))?.status).toBe('waiting');
    expect((await reloaded.get('child-1'))?.selfUsage?.totalTokens).toBe(15);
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

  test('computes exact recursive aggregateTreeUsage across multi-level run trees', async () => {
    const runsDir = await makeTempDir();
    const index = new RunIndex({ runsDir });
    await populateUsageTree(index);

    const rootTree = await index.aggregateTreeUsage('root');
    expect(rootTree.selfUsage).toEqual({
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      costUsd: 0.01,
    });
    expect(rootTree.childrenUsage.inputTokens).toBe(290);
    expect(rootTree.childrenUsage.outputTokens).toBe(135);
    expect(rootTree.childrenUsage.totalTokens).toBe(425);
    expect(rootTree.childrenUsage.costUsd).toBeCloseTo(0.027, 10);
    expect(rootTree.totalUsage.inputTokens).toBe(390);
    expect(rootTree.totalUsage.outputTokens).toBe(185);
    expect(rootTree.totalUsage.totalTokens).toBe(575);
    expect(rootTree.totalUsage.costUsd).toBeCloseTo(0.037, 10);

    const childTree = await index.aggregateTreeUsage('child-a');
    expect(childTree.totalUsage.totalTokens).toBe(375);
    expect(childTree.totalUsage.costUsd).toBeCloseTo(0.025, 10);

    expect(await index.aggregateTreeUsage('missing-run')).toEqual({
      selfUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
      childrenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
      totalUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
    });
  });

  test('supports pure in-memory mode including tree usage aggregation', async () => {
    const index = new RunIndex();
    await index.upsert(
      makeEntry({
        runId: 'mem-root',
        status: 'done',
        selfUsage: { inputTokens: 10, outputTokens: 20, totalTokens: 30, costUsd: 0.001 },
      }),
    );
    await index.upsert(
      makeEntry({
        runId: 'mem-child',
        parentRunId: 'mem-root',
        status: 'done',
        selfUsage: { inputTokens: 5, outputTokens: 5, totalTokens: 10, costUsd: 0.002 },
      }),
    );
    expect((await index.list({ status: 'done' })).map((entry) => entry.runId)).toEqual([
      'mem-child',
      'mem-root',
    ]);
    const tree = await index.aggregateTreeUsage('mem-root');
    expect(tree.totalUsage.totalTokens).toBe(40);
    expect(await index.delete('mem-root')).toBe(true);
    expect(await index.get('mem-root')).toBeUndefined();
  });

  test('rejects corrupted per-run meta.json files', async () => {
    const runsDir = await makeTempDir();
    await mkdir(join(runsDir, 'bad-run'), { recursive: true });
    await writeFile(
      join(runsDir, 'bad-run', 'meta.json'),
      JSON.stringify({ runId: 'other-run', machineId: 'w' }),
      'utf8',
    );
    const index = new RunIndex({ runsDir });

    await expect(index.get('bad-run')).rejects.toThrow(/Invalid run metadata/);
    await expect(index.list()).rejects.toThrow(/Invalid run metadata/);
  });
});
