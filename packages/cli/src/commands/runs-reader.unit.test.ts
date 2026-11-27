import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openFsBackend, RunIndex } from '@zf/durable';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { RunStoreReader } from './runs-reader.ts';

const dirs: string[] = [];

const makeRunsDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-runs-reader-'));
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
    const index = new RunIndex({ filePath: backend.layout.indexFile() });
    await index.upsert({
      runId: 'parent-1',
      machineId: 'agent',
      status: 'error',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:01:00.000Z',
      checkpointCount: 3,
    });
    await backend.saveEffects('parent-1', {
      version: 1,
      entries: {
        'fx-1': {
          key: 'fx-1',
          status: 'failed',
          recordedPolicy: 'safe',
          attempts: 5,
          partialOutput: '',
          error: 'Effect reached restart limit (5 attempts)',
          updatedAt: '2026-01-01T00:01:00.000Z',
        },
      },
      steps: {},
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
