import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import type { EffectJournalEntry, RequestAdmissionRecord, StoredCheckpoint } from './contract.ts';
import { FsCheckpointBackend, openFsBackend } from './fs-backend.ts';
import { RunLayout } from './layout.ts';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp(join('.artifacts', 'zf-storage-fs-'));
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

const makeEntry = (
  key: string,
  status: EffectJournalEntry['status'],
  overrides: Partial<EffectJournalEntry> = {},
): EffectJournalEntry => ({
  key,
  status,
  recordedPolicy: 'safe',
  attempts: 1,
  partialOutput: '',
  updatedAt: '2026-11-27T00:00:00.000Z',
  ...overrides,
});

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('FsCheckpointBackend', () => {
  test('persists, lists, loads, and deletes checkpoints atomically while skipping _requests and non-run dirs', async () => {
    const dir = await makeTempDir();
    const layout = new RunLayout(dir);
    const backend = new FsCheckpointBackend({ layout });
    expect(backend.kind).toBe('fs');
    expect(await backend.list()).toEqual([]);
    expect(await backend.load('run-1')).toBeUndefined();

    await mkdir(layout.requestsDir(), { recursive: true });
    await mkdir(join(dir, '.hidden-dir'), { recursive: true });
    await mkdir(join(dir, 'empty-run-dir'), { recursive: true });
    await writeFile(join(dir, 'stray.txt'), 'ignore', 'utf8');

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

  test('appends JSONL effect events, replays state, tolerates trailing truncation, and rejects invalid schemas', async () => {
    const dir = await makeTempDir();
    const backend = openFsBackend(dir);
    expect(backend.layout.runsDir).toBe(resolve(dir));
    expect(await backend.loadEffects('run-eff')).toBeUndefined();

    await backend.appendEffectEvent('run-eff', {
      kind: 'entry',
      entry: makeEntry('k1', 'in_flight', { partialOutput: 'hi' }),
    });
    await backend.appendEffectEvent('run-eff', {
      kind: 'entry',
      entry: makeEntry('k1', 'committed', { partialOutput: 'hi!', output: { ok: true } }),
    });
    await backend.appendEffectEvent('run-eff', {
      kind: 'step',
      key: 'k1:step:a',
      value: 42,
    });

    const rawLines = (await readFile(backend.layout.effectsFile('run-eff'), 'utf8'))
      .trim()
      .split('\n');
    expect(rawLines).toHaveLength(3);

    const loaded = await backend.loadEffects('run-eff');
    expect(loaded?.entries['k1']?.status).toBe('committed');
    expect(loaded?.entries['k1']?.output).toEqual({ ok: true });
    expect(loaded?.steps['k1:step:a']).toBe(42);

    await appendFile(
      backend.layout.effectsFile('run-eff'),
      '{"kind":"entry","entry":{"trun',
      'utf8',
    );
    const recovered = await backend.loadEffects('run-eff');
    expect(recovered?.entries['k1']?.status).toBe('committed');
    expect(await readFile(backend.layout.effectsFile('run-eff'), 'utf8')).toBe(
      `${rawLines.join('\n')}\n{"kind":"entry","entry":{"trun`,
    );

    await writeFile(
      backend.layout.effectsFile('run-eff'),
      `${JSON.stringify({ version: 9 })}\n`,
      'utf8',
    );
    await expect(backend.loadEffects('run-eff')).rejects.toThrow(/Invalid effect journal/);
  });

  test('recovers a torn trailing append before accepting new events', async () => {
    const backend = openFsBackend(await makeTempDir());
    const release = await backend.acquireRunLock('recovery');
    try {
      await backend.appendEffectEvent('recovery', { kind: 'step', key: 'before', value: '你好' });
      await appendFile(backend.layout.effectsFile('recovery'), '{"kind":"step","key":"torn');
      const torn = await readFile(backend.layout.effectsFile('recovery'), 'utf8');
      expect((await backend.loadEffects('recovery'))?.steps).toEqual({ before: '你好' });
      expect(await readFile(backend.layout.effectsFile('recovery'), 'utf8')).toBe(torn);
      await backend.repairEffects('recovery');
      await backend.appendEffectEvent('recovery', { kind: 'step', key: 'after', value: 42 });
      expect((await backend.loadEffects('recovery'))?.steps).toEqual({ before: '你好', after: 42 });
    } finally {
      await release();
    }
  });

  test('admits concurrent requests atomically via wx temp files and atomic POSIX links under _requests/<sha256>.json', async () => {
    const dir = await makeTempDir();
    const backend = openFsBackend(dir);
    const scopeKey = 'start:req-race';
    expect(await backend.loadRequest(scopeKey)).toBeUndefined();

    const contenders: RequestAdmissionRecord[] = Array.from({ length: 10 }, (_, idx) => ({
      requestId: 'req-race',
      runId: `run-${String(idx)}`,
      kind: 'start',
      admittedAt: '2026-11-27T00:00:00.000Z',
    }));

    const results = await Promise.all(
      contenders.map((record) => openFsBackend(dir).admitRequest(scopeKey, record)),
    );
    const winners = results.filter((res) => res.admitted);
    const losers = results.filter((res) => !res.admitted);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(9);

    const winningRecord = winners[0]?.record;
    expect(winningRecord).toBeDefined();
    for (const loser of losers) {
      expect(loser.record).toEqual(winningRecord);
    }
    expect(await backend.loadRequest(scopeKey)).toEqual(winningRecord);
    expect(await backend.list()).toEqual([]);
  });

  test('serializes same-run sessions via acquireRunLock without blocking independent runs', async () => {
    const dir = await makeTempDir();
    const backend = openFsBackend(dir);
    const order: string[] = [];

    const releaseFirst = await backend.acquireRunLock('run-lock');
    order.push('first-acquired');

    const releaseOther = await backend.acquireRunLock('run-other');
    order.push('other-acquired');
    await releaseOther();

    const secondWaiter = backend.acquireRunLock('run-lock').then(async (releaseSecond) => {
      order.push('second-acquired');
      await releaseSecond();
      await releaseSecond();
    });

    await new Promise((resolve) => setTimeout(resolve, 35));
    expect(order).toEqual(['first-acquired', 'other-acquired']);

    order.push('first-releasing');
    await releaseFirst();
    await releaseFirst();
    await secondWaiter;
    expect(order).toEqual([
      'first-acquired',
      'other-acquired',
      'first-releasing',
      'second-acquired',
    ]);
  });
});
