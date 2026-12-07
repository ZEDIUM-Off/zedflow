import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DurableRunner,
  FsCheckpointBackend,
  JsonlTraceSink,
  MemoryCheckpointBackend,
  RunIndex,
  RunLayout,
} from '@zf/durable';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { ContractViolationError, createAsyncLogic, createMachine, setup, types } from 'xstate';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-storage-business-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const createStageActors = (options: {
  readonly shouldHangSecondStep: () => boolean;
  readonly onSecondStepStarted?: () => void;
}) => ({
  fetchStageOne: createAsyncLogic<string, { item: string }>({
    run: async ({ input }) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return `prepared:${input.item}`;
    },
  }),
  fetchStageTwo: createAsyncLogic<string, { prepared: string }>({
    run: async ({ input, signal }) => {
      options.onSecondStepStarted?.();
      if (options.shouldHangSecondStep()) {
        return new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('process-crashed')));
        });
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      return `committed:${input.prepared}`;
    },
  }),
});

const buildMultiStepMachine = (options: {
  readonly shouldHangSecondStep: () => boolean;
  readonly onSecondStepStarted?: () => void;
}) =>
  setup({
    actors: createStageActors(options),
    schemas: {
      context: types<{ item: string; prepared: string; committed: string }>(),
    },
  }).createMachine({
    id: 'multiStepOrder',
    version: '1.0.0',
    context: { item: 'widget', prepared: '', committed: '' },
    initial: 'stageOne',
    states: {
      stageOne: {
        invoke: {
          src: 'fetchStageOne',
          input: ({ context }) => ({ item: context.item }),
          onDone: ({ context, event }) => ({
            target: 'stageTwo',
            context: { ...context, prepared: event.output },
          }),
        },
      },
      stageTwo: {
        invoke: {
          src: 'fetchStageTwo',
          input: ({ context }) => ({ prepared: context.prepared }),
          onDone: ({ context, event }) => ({
            target: 'done',
            context: { ...context, committed: event.output },
          }),
        },
      },
      done: { type: 'final' },
    },
  });

describe('durable execution lifecycle on real disk', () => {
  test('recovers mid-run crash during invoked async actor and completes from disk checkpoint', async () => {
    const dir = await makeTempDir();
    const layout = new RunLayout(dir);
    const crashController = new AbortController();

    const crashingMachine = buildMultiStepMachine({
      shouldHangSecondStep: () => true,
      onSecondStepStarted: () => {
        setTimeout(() => crashController.abort(), 15);
      },
    });
    const firstRunner = new DurableRunner({
      backend: new FsCheckpointBackend({ layout }),
      layout,
    });
    const crashed = await firstRunner.start({
      runId: 'order-crash-1',
      logic: crashingMachine,
      signal: crashController.signal,
    });

    expect(crashed.status).toBe('stopped');
    expect(crashed.snapshot.value).toBe('stageTwo');
    expect(crashed.snapshot.context.prepared).toBe('prepared:widget');

    const recoveredMachine = buildMultiStepMachine({ shouldHangSecondStep: () => false });
    const freshRunner = new DurableRunner({
      backend: new FsCheckpointBackend({ layout }),
      layout,
    });
    const completed = await freshRunner.resume('order-crash-1', recoveredMachine);

    expect(completed.status).toBe('done');
    expect(completed.snapshot.value).toBe('done');
    expect(completed.snapshot.context).toEqual({
      item: 'widget',
      prepared: 'prepared:widget',
      committed: 'committed:prepared:widget',
    });
    expect((await freshRunner.index.get('order-crash-1'))?.status).toBe('done');
  });

  test('persists delayed transition before expiry and completes after scheduledAt in a fresh runner', async () => {
    const dir = await makeTempDir();
    const layout = new RunLayout(dir);
    const delayedMachine = createMachine({
      id: 'deadlineMachine',
      version: '1.0.0',
      initial: 'waiting',
      states: {
        waiting: { after: { 50: { target: 'timedOut' } } },
        timedOut: { type: 'final' },
      },
    });

    const firstRunner = new DurableRunner({
      backend: new FsCheckpointBackend({ layout }),
      layout,
      liveTimers: true,
    });
    const parked = await firstRunner.start({
      runId: 'timer-disk-1',
      logic: delayedMachine,
      waitForTimers: false,
    });
    expect(parked.status).toBe('waiting');
    expect(parked.snapshot.value).toBe('waiting');

    const persistedRaw = await readFile(layout.checkpointFile('timer-disk-1'), 'utf8');
    expect(persistedRaw).toContain('"scheduledAt"');

    const freshRunner = new DurableRunner({
      backend: new FsCheckpointBackend({ layout }),
      layout,
      liveTimers: true,
    });
    const completed = await freshRunner.resume('timer-disk-1', delayedMachine, {
      waitForTimers: true,
    });
    expect(completed.status).toBe('done');
    expect(completed.snapshot.value).toBe('timedOut');
  });

  test('tracks parent and child runs in RunIndex and writes redacted trace.jsonl', async () => {
    const dir = await makeTempDir();
    const layout = new RunLayout(dir);
    const index = new RunIndex({ filePath: layout.indexFile() });
    const runner = new DurableRunner({
      backend: new FsCheckpointBackend({ layout }),
      index,
      layout,
    });

    const secretMachine = setup({
      schemas: {
        context: types<{ apiKey: string; label: string }>(),
        events: { RUN: types<{ token: string }>() },
      },
    }).createMachine({
      id: 'auditedWorkflow',
      initial: 'idle',
      context: { apiKey: 'sk-live-99999', label: 'visible-label' },
      states: {
        idle: {
          on: {
            RUN: ({ event }) => ({
              target: 'done',
              context: { apiKey: event.token, label: 'finished' },
            }),
          },
        },
        done: { type: 'final' },
      },
    });

    await runner.start({ runId: 'parent-run', logic: secretMachine });
    await runner.start({ runId: 'child-run', parentRunId: 'parent-run', logic: secretMachine });
    await runner.send('child-run', secretMachine, { type: 'RUN', token: 'tok-secret-123' });

    const children = await new RunIndex({ filePath: layout.indexFile() }).childrenOf('parent-run');
    expect(children.map((entry) => entry.runId)).toEqual(['child-run']);
    expect(children[0]?.status).toBe('done');
    expect(children[0]?.checkpointCount).toBe(2);

    const traceRaw = await readFile(layout.traceFile('child-run'), 'utf8');
    expect(traceRaw).not.toContain('sk-live-99999');
    expect(traceRaw).not.toContain('tok-secret-123');
    expect(traceRaw).toContain('[REDACTED]');
    expect(traceRaw).toContain('visible-label');

    const traceRecords = await new JsonlTraceSink({
      runId: 'child-run',
      filePath: layout.traceFile('child-run'),
    }).readAll();
    expect(traceRecords.length).toBeGreaterThanOrEqual(2);
  });

  test('leaves zero files on disk in ephemeral mode with MemoryCheckpointBackend', async () => {
    const dir = await makeTempDir();
    const layout = new RunLayout(dir);
    const runner = new DurableRunner({
      backend: new MemoryCheckpointBackend(),
      layout,
    });
    const ephemeralMachine = createMachine({
      id: 'ephemeralFlow',
      initial: 'open',
      states: {
        open: { on: { CLOSE: { target: 'closed' } } },
        closed: { type: 'final' },
      },
    });

    const started = await runner.start({ runId: 'eph-1', logic: ephemeralMachine });
    expect(started.status).toBe('waiting');
    const finished = await runner.send('eph-1', ephemeralMachine, { type: 'CLOSE' });
    expect(finished.status).toBe('done');

    const files = await readdir(dir);
    expect(files).toEqual([]);
  });

  test('preserves restored absolute timer deadline when host clock rolls back behind scheduledAt', async () => {
    const dir = await makeTempDir();
    const layout = new RunLayout(dir);
    const delayedMachine = createMachine({
      id: 'rollbackDeadlineMachine',
      version: '1.0.0',
      initial: 'waiting',
      states: {
        waiting: { after: { '1m': { target: 'timedOut' } } },
        timedOut: { type: 'final' },
      },
    });

    let clock = 10_000;
    const firstRunner = new DurableRunner({
      backend: new FsCheckpointBackend({ layout }),
      layout,
      now: () => clock,
      liveTimers: false,
    });
    const parked = await firstRunner.start({ runId: 'timer-rollback-1', logic: delayedMachine });
    expect(parked.status).toBe('waiting');

    // Host clock steps backward below scheduledAt (10_000); deadline remains 70_000.
    clock = 5_000;
    const rollbackRunner = new DurableRunner({
      backend: new FsCheckpointBackend({ layout }),
      layout,
      now: () => clock,
      liveTimers: false,
    });
    const beforeDeadline = await rollbackRunner.resume('timer-rollback-1', delayedMachine);
    expect(beforeDeadline.status).toBe('waiting');

    clock = 69_999;
    const justBefore = await rollbackRunner.resume('timer-rollback-1', delayedMachine);
    expect(justBefore.status).toBe('waiting');

    clock = 70_000;
    const atDeadline = await rollbackRunner.resume('timer-rollback-1', delayedMachine);
    expect(atDeadline.status).toBe('done');
    expect(atDeadline.snapshot.value).toBe('timedOut');
  });

  test('preserves last valid checkpoint and skips effects when a transition violates machine invariants', async () => {
    const dir = await makeTempDir();
    const layout = new RunLayout(dir);
    let sideEffects = 0;
    const guardedMachine = setup({
      schemas: {
        context: types<{ balance: number }>(),
        events: { DEBIT: types<{ amount: number }>() },
      },
    }).createMachine({
      id: 'guardedLedger',
      initial: 'open',
      context: { balance: 10 },
      invariants: {
        nonNegativeBalance: ({ snapshot }) => snapshot.context.balance >= 0,
      },
      states: {
        open: {
          on: {
            DEBIT: ({ context, event }, enq) => {
              enq(() => {
                sideEffects += 1;
              });
              return { context: { balance: context.balance - event.amount } };
            },
          },
        },
      },
    });

    const runner = new DurableRunner({
      backend: new FsCheckpointBackend({ layout }),
      layout,
    });
    await runner.start({ runId: 'ledger-1', logic: guardedMachine });
    const afterValid = await runner.send('ledger-1', guardedMachine, { type: 'DEBIT', amount: 4 });
    expect(afterValid.snapshot.context).toEqual({ balance: 6 });
    expect(sideEffects).toBe(1);

    await expect(
      runner.send('ledger-1', guardedMachine, { type: 'DEBIT', amount: 10 }),
    ).rejects.toBeInstanceOf(ContractViolationError);
    expect(sideEffects).toBe(1);

    const recovered = await runner.resume('ledger-1', guardedMachine);
    expect(recovered.snapshot.context).toEqual({ balance: 6 });
  });
});
