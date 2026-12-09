import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TraceReader } from '@zf/tools';
import { expect } from 'vite-plus/test';

interface CliResult {
  readonly code: number;
  readonly stdout: string;
}

export const assertStoredRuns = async (runsDir: string, ids: readonly string[]): Promise<void> => {
  expect(ids).toHaveLength(3);
  for (const id of ids) {
    for (const file of ['checkpoint.json', 'effects.jsonl', 'meta.json']) {
      expect((await readFile(join(runsDir, id, file), 'utf8')).length).toBeGreaterThan(0);
    }
    const page = await new TraceReader(join(runsDir, id, 'trace.jsonl')).readPage({
      offset: 0,
      limit: 100,
    });
    expect(page.entries.length).toBeGreaterThan(0);
  }
};

export const assertRunTree = async (
  runId: string,
  invoke: (args: readonly string[]) => Promise<CliResult>,
): Promise<void> => {
  const tree = await invoke(['runs', 'list', '--json']);
  expect(tree.code).toBe(0);
  expect(JSON.parse(tree.stdout)).toMatchObject({
    runs: [
      {
        run: { runId },
        children: [{ run: { childActorId: 'researcher' } }, { run: { childActorId: 'reviewer' } }],
      },
    ],
  });
  expect((await invoke(['runs', 'list'])).stdout).toContain('└─');
  const flat = await invoke(['runs', 'list', '--flat', '--json']);
  expect((JSON.parse(flat.stdout) as { runs: unknown[] }).runs).toHaveLength(3);
  const inspected = await invoke(['runs', 'inspect', runId, '--json']);
  expect(inspected.code).toBe(0);
  expect(JSON.parse(inspected.stdout)).toMatchObject({
    selfUsage: { totalTokens: 0 },
    childrenUsage: { totalTokens: 15, costUsd: 0.375 },
    totalUsage: { totalTokens: 15, costUsd: 0.375 },
    children: [
      { run: { selfUsage: { totalTokens: 10 } } },
      { run: { selfUsage: { totalTokens: 5 } } },
    ],
  });
};
