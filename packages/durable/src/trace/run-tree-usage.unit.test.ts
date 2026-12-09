import { expect, test } from 'vite-plus/test';
import type { RunIndexEntry } from './run-index.ts';
import { aggregateRunTreeUsage } from '../index.ts';

const entry = (runId: string, parentRunId?: string): RunIndexEntry => ({
  runId,
  machineId: 'machine',
  status: 'done',
  createdAt: 'now',
  updatedAt: 'now',
  checkpointCount: 0,
  ...(parentRunId === undefined ? {} : { parentRunId }),
  selfUsage: { inputTokens: 1, outputTokens: 2, totalTokens: 3, costUsd: 0.1 },
});

test('aggregateRunTreeUsage includes all descendants but not siblings or orphaned trees', () => {
  const entries = [
    entry('root'),
    entry('child', 'root'),
    entry('grandchild', 'child'),
    entry('other'),
  ];
  expect(aggregateRunTreeUsage(entries, 'root').totalUsage.totalTokens).toBe(9);
  expect(aggregateRunTreeUsage(entries, 'child').totalUsage.totalTokens).toBe(6);
  expect(
    aggregateRunTreeUsage([entry('orphan', 'missing')], 'missing').totalUsage.totalTokens,
  ).toBe(0);
  expect(aggregateRunTreeUsage(entries, 'other').childrenUsage.totalTokens).toBe(0);
});

test('aggregateRunTreeUsage detects cycles and handles deep descendant trees without recursion', () => {
  expect(() =>
    aggregateRunTreeUsage([entry('root', 'child'), entry('child', 'root')], 'root'),
  ).toThrow(/Cycle/);
  const entries = Array.from({ length: 10_000 }, (_, i) =>
    entry(String(i), i === 0 ? undefined : String(i - 1)),
  );
  expect(aggregateRunTreeUsage(entries, '0').totalUsage.totalTokens).toBe(30_000);
});
