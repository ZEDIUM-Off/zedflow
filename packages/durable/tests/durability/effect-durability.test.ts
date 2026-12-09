import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CheckpointBackend,
  DurableEffectInterruptedError,
  DurableRunner,
  type EffectReplayPolicy,
  openFsBackend,
} from '@zf/durable';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createAsyncLogic, createMachine, setup, types } from 'xstate';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-durable-effects-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const buildToolMachine = (
  runTool: (
    args: { readonly input: { readonly cmd: string } },
    enq: {
      readonly emit: (event: { readonly type: 'tool.output'; readonly chunk: string }) => void;
      readonly step: <T>(key: string, fn: () => T | PromiseLike<T>) => Promise<T>;
    },
  ) => Promise<string>,
) =>
  setup({
    actors: {
      runTool: createAsyncLogic<
        string,
        { readonly cmd: string },
        { readonly type: 'tool.output'; readonly chunk: string }
      >({ run: runTool }),
    },
    schemas: {
      context: types<{ output: string; error: unknown }>(),
    },
  }).createMachine({
    id: 'toolWorkflow',
    version: '1.0.0',
    context: { output: '', error: undefined },
    initial: 'working',
    states: {
      working: {
        invoke: {
          src: 'runTool',
          input: { cmd: 'deploy' },
          onDone: ({ event }) => ({
            target: 'done',
            context: { output: event.output, error: undefined },
          }),
          onError: ({ event }) => ({
            target: 'failed',
            context: { output: '', error: event.error },
          }),
        },
      },
      done: { type: 'final' },
      failed: { type: 'final' },
    },
  });

const crashWhileInFlight = async (
  dir: string,
  runId: string,
  policy: EffectReplayPolicy,
  chunks: readonly string[],
) => {
  const controller = new AbortController();
  const machine = buildToolMachine(async (_args, enq) => {
    for (const chunk of chunks) {
      enq.emit({ type: 'tool.output', chunk });
    }
    setTimeout(() => controller.abort(), 15);
    return new Promise<string>(() => undefined);
  });
  const runner = await DurableRunner.open(openFsBackend(dir), {
    resolveEffectPolicy: () => ({ policy }),
  });
  const crashed = await runner.start({ runId, logic: machine, signal: controller.signal });
  expect(crashed.status).toBe('stopped');
};

describe('durable effect journal, policies, and admission on real disk', () => {
  test('Effect Sandwich: checkpoint and in_flight effect are on disk before effect completes', async () => {
    const dir = await makeTempDir();
    const backend = openFsBackend(dir);
    let sawCheckpoint = false;
    let sawInFlight = false;
    const machine = buildToolMachine(async () => {
      const cp = await backend.load('sandwich-disk');
      const fx = await backend.loadEffects('sandwich-disk');
      sawCheckpoint = cp !== undefined;
      sawInFlight = Object.values(fx?.entries ?? {}).some((e) => e.status === 'in_flight');
      return 'done-ok';
    });

    const runner = await DurableRunner.open(backend);
    const result = await runner.start({ runId: 'sandwich-disk', logic: machine });
    expect(result.status).toBe('done');
    expect(sawCheckpoint).toBe(true);
    expect(sawInFlight).toBe(true);
  });

  test('crash during unsafe effect blocks replay and preserves partialOutput from tool.output', async () => {
    const dir = await makeTempDir();
    await crashWhileInFlight(dir, 'unsafe-crash', 'unsafe', ['step 1\n', 'step 2\n']);

    let replayed = 0;
    const machine = buildToolMachine(async () => {
      replayed += 1;
      return 'should-not-run';
    });

    const runner = await DurableRunner.open(openFsBackend(dir), {
      resolveEffectPolicy: () => ({
        policy: 'unsafe',
        formatInterrupted: (ctx) => `${ctx.reason}|${ctx.partialOutput}`,
      }),
    });
    const resumed = await runner.resume('unsafe-crash', machine);
    expect(replayed).toBe(0);
    expect(resumed.status).toBe('done');
    expect(resumed.snapshot.context.output).toBe('interrupted|step 1\nstep 2\n');
  });

  test('crash during unsafe effect without formatInterrupted fails with DurableEffectInterruptedError', async () => {
    const dir = await makeTempDir();
    await crashWhileInFlight(dir, 'unsafe-err', 'unsafe', ['partial-err']);

    let replayed = 0;
    const machine = buildToolMachine(async () => {
      replayed += 1;
      return 'never';
    });

    const runner = await DurableRunner.open(openFsBackend(dir));
    const resumed = await runner.resume('unsafe-err', machine);
    expect(replayed).toBe(0);
    expect(resumed.snapshot.value).toBe('failed');
    const err = resumed.snapshot.context.error;
    expect(err).toBeInstanceOf(DurableEffectInterruptedError);
    expect((err as DurableEffectInterruptedError).partialOutput).toBe('partial-err');
  });

  test('crash during safe effect retries automatically and memoizes enq.step first-write-wins', async () => {
    const dir = await makeTempDir();
    const controller = new AbortController();
    let stepComputations = 0;
    let bodyRuns = 0;

    const crashMachine = buildToolMachine(async (_args, enq) => {
      bodyRuns += 1;
      await enq.step('fetch-token', () => {
        stepComputations += 1;
        return 'tok-first';
      });
      setTimeout(() => controller.abort(), 15);
      return new Promise<string>(() => undefined);
    });
    const firstRunner = await DurableRunner.open(openFsBackend(dir), {
      resolveEffectPolicy: () => ({ policy: 'safe' }),
    });
    await firstRunner.start({
      runId: 'safe-retry',
      logic: crashMachine,
      signal: controller.signal,
    });

    const recoveryMachine = buildToolMachine(async (_args, enq) => {
      bodyRuns += 1;
      const token = await enq.step('fetch-token', () => {
        stepComputations += 1;
        return 'tok-second';
      });
      return `used:${token}`;
    });
    const freshRunner = await DurableRunner.open(openFsBackend(dir), {
      resolveEffectPolicy: () => ({ policy: 'safe' }),
    });
    const completed = await freshRunner.resume('safe-retry', recoveryMachine);
    expect(completed.status).toBe('done');
    expect(completed.snapshot.context.output).toBe('used:tok-first');
    expect(bodyRuns).toBe(2);
    expect(stepComputations).toBe(1);
  });

  test('double guard blocks replay when policy changes safe->unsafe or unsafe->safe across crash', async () => {
    const dir = await makeTempDir();
    await crashWhileInFlight(dir, 'safe-to-unsafe', 'safe', ['a']);
    await crashWhileInFlight(dir, 'unsafe-to-safe', 'unsafe', ['b']);

    let replayed = 0;
    const machine = buildToolMachine(async () => {
      replayed += 1;
      return 'nope';
    });

    const runnerUnsafe = await DurableRunner.open(openFsBackend(dir), {
      resolveEffectPolicy: () => ({
        policy: 'unsafe',
        formatInterrupted: (ctx) => `blocked:${ctx.reason}:${ctx.partialOutput}`,
      }),
    });
    const res1 = await runnerUnsafe.resume('safe-to-unsafe', machine);
    expect(res1.snapshot.context.output).toBe('blocked:interrupted:a');

    const runnerSafe = await DurableRunner.open(openFsBackend(dir), {
      resolveEffectPolicy: () => ({
        policy: 'safe',
        formatInterrupted: (ctx) => `blocked:${ctx.reason}:${ctx.partialOutput}`,
      }),
    });
    const res2 = await runnerSafe.resume('unsafe-to-safe', machine);
    expect(res2.snapshot.context.output).toBe('blocked:interrupted:b');
    expect(replayed).toBe(0);
  });

  test('stops retrying safe effect after restartLimit and surfaces restart_limit', async () => {
    const dir = await makeTempDir();
    await crashWhileInFlight(dir, 'limit-run', 'safe', ['attempt-1|']);

    let resumeAttempts = 0;
    const crashingAgain = () => {
      const ctrl = new AbortController();
      const machine = buildToolMachine(async (_args, enq) => {
        resumeAttempts += 1;
        enq.emit({ type: 'tool.output', chunk: `attempt-${String(resumeAttempts + 1)}|` });
        setTimeout(() => ctrl.abort(), 15);
        return new Promise<string>(() => undefined);
      });
      return { ctrl, machine };
    };

    const second = crashingAgain();
    const runner2 = await DurableRunner.open(openFsBackend(dir), {
      restartLimit: 2,
      resolveEffectPolicy: () => ({ policy: 'safe' }),
    });
    await runner2.resume('limit-run', second.machine, { signal: second.ctrl.signal });

    const runner3 = await DurableRunner.open(openFsBackend(dir), {
      restartLimit: 2,
      resolveEffectPolicy: () => ({
        policy: 'safe',
        formatInterrupted: (ctx) => `${ctx.reason}:${String(ctx.attempts)}`,
      }),
    });
    const finalResult = await runner3.resume('limit-run', second.machine);
    expect(resumeAttempts).toBe(1);
    expect(finalResult.status).toBe('done');
    expect(finalResult.snapshot.context.output).toBe('restart_limit:2');
  });

  test('crash after effect commit replays cached output on resume without re-executing even when unsafe', async () => {
    const dir = await makeTempDir();
    const base = openFsBackend(dir);
    const controller = new AbortController();
    const spyBackend: CheckpointBackend = {
      kind: 'fs',
      load: (id) => base.load(id),
      save: (rec) => base.save(rec),
      list: () => base.list(),
      delete: (id) => base.delete(id),
      loadEffects: (id) => base.loadEffects(id),
      repairEffects: (id) => base.repairEffects(id),
      appendEffectEvent: async (id, event) => {
        await base.appendEffectEvent(id, event);
        if (event.kind === 'entry' && event.entry.status === 'committed') {
          controller.abort();
        }
      },
      loadRequest: (key) => base.loadRequest(key),
      admitRequest: (key, rec) => base.admitRequest(key, rec),
      acquireRunLock: (id) => base.acquireRunLock(id),
    };

    let executions = 0;
    const machine = buildToolMachine(async () => {
      executions += 1;
      return 'committed-once';
    });

    const firstRunner = await DurableRunner.open(spyBackend, { layout: base.layout });
    const crashed = await firstRunner.start({
      runId: 'post-commit-crash',
      logic: machine,
      signal: controller.signal,
    });
    expect(crashed.status).toBe('stopped');
    expect(executions).toBe(1);

    const freshRunner = await DurableRunner.open(openFsBackend(dir));
    const completed = await freshRunner.resume('post-commit-crash', machine);
    expect(completed.status).toBe('done');
    expect(completed.snapshot.context.output).toBe('committed-once');
    expect(executions).toBe(1);
  });

  test('deduplicates start() and send() by requestId across fresh DurableRunner.open(openFsBackend(dir))', async () => {
    const dir = await makeTempDir();
    const machine = createMachine({
      id: 'dedupFlow',
      initial: 'open',
      context: { ticks: 0 },
      states: {
        open: {
          on: {
            TICK: ({ context }) => ({ target: 'open', context: { ticks: context.ticks + 1 } }),
            DONE: { target: 'done' },
          },
        },
        done: { type: 'final' },
      },
    });

    const runner1 = await DurableRunner.open(openFsBackend(dir));
    const started = await runner1.start({ logic: machine, requestId: 'req-start-disk' });

    const runner2 = await DurableRunner.open(openFsBackend(dir));
    const dupStarted = await runner2.start({ logic: machine, requestId: 'req-start-disk' });
    expect(dupStarted.runId).toBe(started.runId);
    expect(await runner2.backend.list()).toEqual([started.runId]);

    const tick1 = await runner2.send(
      started.runId,
      machine,
      { type: 'TICK' },
      { requestId: 'req-tick-1' },
    );
    const runner3 = await DurableRunner.open(openFsBackend(dir));
    const tickDup = await runner3.send(
      started.runId,
      machine,
      { type: 'TICK' },
      { requestId: 'req-tick-1' },
    );
    expect(tick1.snapshot.context.ticks).toBe(1);
    expect(tickDup.snapshot.context.ticks).toBe(1);
  });
});
