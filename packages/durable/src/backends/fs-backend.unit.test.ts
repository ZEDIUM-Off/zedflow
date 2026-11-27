import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import type { EffectJournalState, RequestAdmissionRecord, StoredCheckpoint } from './contract.ts';
import { FsCheckpointBackend, openFsBackend } from './fs-backend.ts';
import { RunLayout } from './layout.ts';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-storage-fs-'));
  tempDirs.push(dir);
  return dir;
};

const makeRecord = (runId: string, nextTransitionIndex: number): StoredCheckpoint => ({
  runId,
  machineId: 'pipeline',
  machineVersion: '2.0',
  savedAt: '2026-11-26T00:00:00.000Z',
  checkpoint: {
    snapshot: { status: 'active', output: undefined, error: undefined },
    nextTransitionIndex,
    inbox: [],
  },
});

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('FsCheckpointBackend', () => {
  test('persists, lists, loads, and deletes checkpoints atomically on disk', async () => {
    const dir = await makeTempDir();
    const backend = new FsCheckpointBackend({ layout: new RunLayout(dir) });
    expect(backend.kind).toBe('fs');
    expect(await backend.list()).toEqual([]);
    expect(await backend.load('run-1')).toBeUndefined();

    await backend.save(makeRecord('run-2', 1));
    await backend.save(makeRecord('run-1', 3));
    expect(await backend.list()).toEqual(['run-1', 'run-2']);

    const loaded = await backend.load('run-1');
    expect(loaded?.checkpoint.nextTransitionIndex).toBe(3);

    expect(await backend.delete('run-1')).toBe(true);
    expect(await backend.delete('run-1')).toBe(false);
    expect(await backend.list()).toEqual(['run-2']);
  });

  test('rejects corrupted checkpoint files on load', async () => {
    const dir = await makeTempDir();
    const layout = new RunLayout(dir);
    const backend = new FsCheckpointBackend({ layout });
    await mkdir(layout.runDir('bad-run'), { recursive: true });
    await writeFile(layout.checkpointFile('bad-run'), JSON.stringify({ broken: true }), 'utf8');

    await expect(backend.load('bad-run')).rejects.toThrow(/Invalid stored checkpoint/);
  });

  test('handles concurrent writes safely via lockfile', async () => {
    const dir = await makeTempDir();
    const backend = new FsCheckpointBackend({ layout: new RunLayout(dir) });
    await Promise.all([
      backend.save(makeRecord('run-concurrent', 1)),
      backend.save(makeRecord('run-concurrent', 2)),
      backend.save(makeRecord('run-concurrent', 3)),
    ]);
    const loaded = await backend.load('run-concurrent');
    expect(loaded).toBeDefined();
    expect([1, 2, 3]).toContain(loaded?.checkpoint.nextTransitionIndex);
  });

  test('persists effect journal state and request admissions via openFsBackend', async () => {
    const dir = await makeTempDir();
    const backend = openFsBackend(dir);
    expect(backend.layout.runsDir).toBe(dir);
    expect(await backend.loadEffects('run-eff')).toBeUndefined();
    expect(await backend.loadRequest('start:req-1')).toBeUndefined();

    const state: EffectJournalState = {
      version: 1,
      entries: {
        k1: {
          key: 'k1',
          status: 'committed',
          recordedPolicy: 'safe',
          attempts: 1,
          partialOutput: 'hi',
          output: { ok: true },
          updatedAt: '2026-11-27T00:00:00.000Z',
        },
      },
      steps: { 'k1:step:a': 42 },
    };
    await backend.saveEffects('run-eff', state);
    expect(await backend.loadEffects('run-eff')).toEqual(state);

    const admission: RequestAdmissionRecord = {
      requestId: 'req-1',
      runId: 'run-eff',
      kind: 'start',
      admittedAt: '2026-11-27T00:00:00.000Z',
    };
    await backend.saveRequest('start:req-1', admission);
    expect(await backend.loadRequest('start:req-1')).toEqual(admission);

    await writeFile(backend.layout.effectsFile('run-eff'), JSON.stringify({ version: 9 }), 'utf8');
    await expect(backend.loadEffects('run-eff')).rejects.toThrow(/Invalid effect journal/);
  });
});
