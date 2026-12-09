import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { openFsBackend } from '../backends/fs-backend.ts';
import { RunLayout } from '../backends/layout.ts';
import { openMemoryBackend } from '../backends/memory-backend.ts';
import { RunIndex } from '../trace/run-index.ts';
import {
  admitRequest,
  createDefaultIndex,
  resolveBackendLayout,
  resolveTraceSink,
} from './run-resources.ts';
import { openRunContext } from './open-context.ts';
import { DurableRunStore } from './run-store.ts';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-open-ctx-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('open-context helpers', () => {
  test('resolves layout, default index, trace sink, and request admission for fs and memory backends', async () => {
    const dir = await makeTempDir();
    const fsBackend = openFsBackend(dir);
    const memBackend = openMemoryBackend();

    expect(resolveBackendLayout(fsBackend)).toBe(fsBackend.layout);
    expect(resolveBackendLayout(memBackend)).toBeUndefined();
    const explicitLayout = new RunLayout(join(dir, 'custom'));
    expect(resolveBackendLayout(fsBackend, explicitLayout)).toBe(explicitLayout);

    const fsIndex = createDefaultIndex(fsBackend, undefined, fsBackend.layout);
    expect(fsIndex).toBeInstanceOf(RunIndex);
    const memIndex = createDefaultIndex(memBackend);
    expect(memIndex).toBeInstanceOf(RunIndex);

    await admitRequest(
      memBackend,
      'start:req-1',
      { requestId: 'req-1', runId: 'run-1', kind: 'start' },
      () => 1_700_000_000_000,
    );
    expect(await memBackend.loadRequest('start:req-1')).toEqual({
      requestId: 'req-1',
      runId: 'run-1',
      kind: 'start',
      admittedAt: new Date(1_700_000_000_000).toISOString(),
    });
  });

  test('openRunContext wires journal, adapter, transition index, and trace sink together', async () => {
    const backend = openMemoryBackend();
    const machine = createMachine({
      id: 'simple',
      initial: 'idle',
      states: {
        idle: { on: { GO: { target: 'done' } } },
        done: { type: 'final' },
      },
    });
    const store = new DurableRunStore({ backend, index: new RunIndex() });
    const traceSink = resolveTraceSink('ctx-open-1', backend, Date.now);
    const context = openRunContext({
      runId: 'ctx-open-1',
      logic: machine,
      backend,
      store,
      traceSink,
      now: Date.now,
      liveTimers: false,
      waitForTimers: false,
    });

    const initial = await context.initialize(undefined);
    expect(initial.snapshot.value).toBe('idle');
    const next = await context.applyEvent(initial.snapshot, { type: 'GO' });
    expect(next.snapshot.value).toBe('done');
    await context.dispose();
  });
});
