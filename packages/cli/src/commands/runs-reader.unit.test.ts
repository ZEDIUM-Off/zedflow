import { readFile, readdir, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openFsBackend, RunIndex } from '@zf/durable';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { RunStoreReader } from './runs-reader.ts';

const dirs: string[] = [];

const makeRunsDir = async (): Promise<string> => {
  await mkdir(join(process.cwd(), 'packages/cli/.artifacts'), { recursive: true });
  const dir = await mkdtemp(join(process.cwd(), 'packages/cli/.artifacts', 'zf-runs-reader-'));
  dirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('RunStoreReader', () => {
  test('reads effects with restart_limit interruption reason and child runs', async () => {
    const runsDir = await makeRunsDir();
    const backend = openFsBackend(runsDir);
    const index = new RunIndex({ runsDir: backend.layout.runsDir });
    await index.upsert({
      runId: 'parent-1',
      machineId: 'agent',
      status: 'error',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:01:00.000Z',
      checkpointCount: 3,
    });
    await backend.appendEffectEvent('parent-1', {
      kind: 'entry',
      entry: {
        key: 'fx-1',
        status: 'failed',
        recordedPolicy: 'safe',
        attempts: 5,
        partialOutput: '',
        error: 'Effect reached restart limit (5 attempts)',
        updatedAt: '2026-01-01T00:01:00.000Z',
      },
    });

    const reader = new RunStoreReader(runsDir);
    const inspected = await reader.inspect('parent-1');
    expect(inspected).toMatchObject({
      runId: 'parent-1',
      machineId: 'agent',
      status: 'error',
      steps: 3,
      effects: [
        expect.objectContaining({
          effectKey: 'fx-1',
          status: 'failed',
          replayPolicy: 'safe',
          attempts: 5,
          interruptionReason: 'restart_limit',
        }),
      ],
    });
    expect(await reader.inspect('missing')).toBeUndefined();
  });

  test('parses JSONL trace lines, skips invalid lines, and slices from the tail', async () => {
    const runsDir = await makeRunsDir();
    const backend = openFsBackend(runsDir);
    await mkdir(backend.layout.runDir('r1'), { recursive: true });
    await writeFile(
      backend.layout.traceFile('r1'),
      `${JSON.stringify({ n: 1 })}\nbroken\n${JSON.stringify({ n: 2 })}\n`,
      'utf8',
    );

    const reader = new RunStoreReader(runsDir);
    expect(await reader.trace('r1')).toEqual([{ n: 1 }, { n: 2 }]);
    expect(await reader.trace('r1', 1)).toEqual([{ n: 2 }]);
    expect(await reader.trace('missing')).toBeUndefined();
  });
});

describe('RunStoreReader hierarchy', () => {
  test('scans the index once per tree listing or inspection without disk aggregation per node', async () => {
    const runsDir = await makeRunsDir();
    const entries = ['root', 'child', 'leaf'].map((runId, index) => ({
      runId,
      machineId: runId,
      status: 'done' as const,
      checkpointCount: 1,
      createdAt: '',
      updatedAt: '',
      ...(index === 0 ? {} : { parentRunId: index === 1 ? 'root' : 'child' }),
    }));
    const listSpy = vi.spyOn(RunIndex.prototype, 'list').mockResolvedValue(entries);
    const aggregateSpy = vi.spyOn(RunIndex.prototype, 'aggregateTreeUsage');
    try {
      const reader = new RunStoreReader(runsDir);
      expect(await reader.listTree()).toHaveLength(1);
      expect(listSpy).toHaveBeenCalledTimes(1);
      listSpy.mockClear();
      expect(await reader.inspect('root')).toMatchObject({
        children: [{ run: { runId: 'child' } }],
      });
      expect(listSpy).toHaveBeenCalledTimes(1);
      expect(aggregateSpy).not.toHaveBeenCalled();
    } finally {
      listSpy.mockRestore();
      aggregateSpy.mockRestore();
    }
  });

  test('builds recursive trees and exact usage, limits roots and promotes filtered children and orphans', async () => {
    const runsDir = await makeRunsDir();
    const index = new RunIndex({ runsDir });
    const usage = { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.125 };
    for (const [runId, parentRunId] of [
      ['root', undefined],
      ['child', 'root'],
      ['leaf', 'child'],
      ['orphan', 'missing'],
    ] as const) {
      await index.upsert({
        runId,
        machineId: runId,
        ...(parentRunId === undefined ? {} : { parentRunId, childActorId: runId }),
        status: 'done',
        checkpointCount: 1,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
        selfUsage: usage,
      });
    }
    const reader = new RunStoreReader(runsDir);
    expect((await reader.listFlat()).map((entry) => entry.runId)).toEqual([
      'child',
      'leaf',
      'orphan',
      'root',
    ]);
    expect((await reader.listTree()).map((node) => node.run.runId)).toEqual(['orphan', 'root']);
    expect(await reader.listTree({ limit: 1 })).toHaveLength(1);
    expect(await reader.listFlat({ limit: 1 })).toHaveLength(1);
    const parent = await reader.inspect('root');
    expect(parent).toMatchObject({
      selfUsage: usage,
      childrenUsage: { inputTokens: 4, outputTokens: 6, totalTokens: 10, costUsd: 0.25 },
      totalUsage: { inputTokens: 6, outputTokens: 9, totalTokens: 15, costUsd: 0.375 },
      children: [{ run: { runId: 'child' }, children: [{ run: { runId: 'leaf' } }] }],
    });
    expect(await reader.inspect('child')).toMatchObject({
      parentRunId: 'root',
      childActorId: 'child',
      totalUsage: { totalTokens: 10 },
    });
    expect(await reader.listTree({ machineId: 'child' })).toMatchObject([
      { run: { runId: 'child' }, usage: { totalUsage: { totalTokens: 10 } }, children: [] },
    ]);
  });
});

describe('RunStoreReader read-only inspection', () => {
  test('leaves torn journal tails untouched and creates no files for missing runs', async () => {
    const runsDir = await makeRunsDir();
    const backend = openFsBackend(runsDir);
    const index = new RunIndex({ runsDir });
    await index.upsert({
      runId: 'tail',
      machineId: 'flow',
      status: 'waiting',
      checkpointCount: 0,
      createdAt: '',
      updatedAt: '',
    });
    const journal = '{"kind":"step","key":"seen","value":1}\n{"kind":';
    await writeFile(backend.layout.effectsFile('tail'), journal);
    const before = await readdir(backend.layout.runDir('tail'));
    const reader = new RunStoreReader(runsDir);
    await reader.listTree();
    await reader.inspect('tail');
    await reader.trace('tail');
    expect(await readFile(backend.layout.effectsFile('tail'), 'utf8')).toBe(journal);
    expect(await readdir(backend.layout.runDir('tail'))).toEqual(before);
    expect(await reader.inspect('missing')).toBeUndefined();
    expect(await reader.trace('missing')).toBeUndefined();
    expect(await readdir(runsDir)).toEqual(['tail']);
  });
});
