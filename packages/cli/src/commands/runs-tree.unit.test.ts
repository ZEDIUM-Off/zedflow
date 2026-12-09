import { RunIndex } from '@zf/durable';
import { describe, expect, test } from 'vite-plus/test';
import { buildRunForest, buildRunNode } from './runs-tree.ts';

const seed = async () => {
  const index = new RunIndex();
  for (const [runId, parentRunId] of [
    ['root', undefined],
    ['child', 'root'],
    ['leaf', 'child'],
    ['orphan', 'missing'],
  ] as const) {
    await index.upsert({
      runId,
      ...(parentRunId === undefined ? {} : { parentRunId }),
      machineId: runId,
      status: 'done',
      checkpointCount: 1,
      createdAt: runId,
      updatedAt: runId,
      selfUsage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, costUsd: 0.25 },
    });
  }
  return index;
};

describe('run tree construction', () => {
  test('nests descendants, promotes orphans and retains complete subtree usage under filtering', async () => {
    const index = await seed();
    const entries = await index.list();
    const forest = buildRunForest(entries);
    expect(forest.map((node) => node.run.runId)).toEqual(['orphan', 'root']);
    expect(forest[1]?.children[0]?.children[0]?.run.runId).toBe('leaf');
    expect(forest[1]?.usage.totalUsage.totalTokens).toBe(9);
    const filtered = buildRunForest(
      entries.filter((entry) => entry.runId === 'child'),
      entries,
    );
    expect(filtered[0]).toMatchObject({
      run: { runId: 'child' },
      usage: { totalUsage: { totalTokens: 6 } },
      children: [],
    });
  });

  test('rejects cyclic descendants instead of recursing forever', async () => {
    const index = await seed();
    const entry = await index.get('root');
    if (entry === undefined) {
      throw new Error('Missing root');
    }
    await index.upsert({ ...entry, parentRunId: 'leaf' });
    const entries = await index.list();
    expect(() => buildRunNode(entry, entries)).toThrow('Cycle');
  });
});
