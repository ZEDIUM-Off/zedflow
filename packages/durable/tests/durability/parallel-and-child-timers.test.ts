import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createAsyncLogic, createMachine, setup, types } from 'xstate';
import { DurableRunner, JsonlTraceSink, openFsBackend } from '../../src/index.ts';

const tempDirs: string[] = [];

const makeTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-dur-adv-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const makeHangingTool = (onStart: () => void) =>
  createAsyncLogic<string>({
    run: async () => {
      onStart();
      return new Promise<string>(() => undefined);
    },
  });

const buildParallelMachine = (onStart: () => void) =>
  setup({
    schemas: {
      context: types<{ ticks: number; result: string }>(),
      events: { TICK: types<Record<string, never>>() },
    },
    actors: { unsafeTool: makeHangingTool(onStart) },
  }).createMachine({
    id: 'parallelFlow',
    type: 'parallel',
    context: { ticks: 0, result: '' },
    states: {
      toolRegion: {
        initial: 'running',
        states: {
          running: {
            invoke: {
              id: 'unsafeTool',
              src: 'unsafeTool',
              onDone: ({ context, event }) => ({
                target: 'settled',
                context: { ...context, result: event.output },
              }),
            },
          },
          settled: { type: 'final' },
        },
      },
      sideRegion: {
        initial: 'listening',
        states: {
          listening: {
            on: {
              TICK: ({ context }) => ({
                target: 'listening',
                context: { ...context, ticks: context.ticks + 1 },
              }),
            },
          },
        },
      },
    },
  });

describe('parallel transitions, child timers, and dead-letter tracing', () => {
  test('matches in_flight unsafe effect across restore even after a parallel region advances transitions', async () => {
    const dir = await makeTempDir();
    const controller = new AbortController();
    let invocations = 0;
    const onStart = () => {
      invocations += 1;
    };

    const runner1 = await DurableRunner.open(openFsBackend(dir));
    setTimeout(() => controller.abort(), 30);
    const first = await runner1.start({
      runId: 'parallel-run',
      logic: buildParallelMachine(onStart),
      signal: controller.signal,
    });
    expect(first.status).toBe('stopped');
    expect(invocations).toBe(1);

    const runner2 = await DurableRunner.open(openFsBackend(dir), {
      resolveEffectPolicy: () => ({
        policy: 'unsafe',
        formatInterrupted: (ctx) => `blocked:${ctx.reason}`,
      }),
    });
    const resumed = await runner2.send('parallel-run', buildParallelMachine(onStart), {
      type: 'TICK',
    });
    expect(invocations).toBe(1);
    expect(resumed.snapshot.context.ticks).toBe(1);
    expect(resumed.snapshot.context.result).toBe('blocked:interrupted');
  });

  test('routes child-machine delayed timers to the child actor via durable.getActorRef', async () => {
    const dir = await makeTempDir();
    const childMachine = createMachine({
      id: 'delayedChild',
      initial: 'waiting',
      states: {
        waiting: { after: { 25: { target: 'done' } } },
        done: { type: 'final', output: 'child-timer-fired' },
      },
    });
    const parentMachine = setup({
      schemas: { context: types<{ childOutput: string }>() },
      actors: { timerChild: childMachine },
    }).createMachine({
      id: 'parentWithChildTimer',
      initial: 'spawning',
      context: { childOutput: '' },
      states: {
        spawning: {
          invoke: {
            id: 'timerChild',
            src: 'timerChild',
            onDone: ({ event }) => ({
              target: 'done',
              context: { childOutput: String(event.output) },
            }),
          },
        },
        done: { type: 'final' },
      },
    });

    const runner = await DurableRunner.open(openFsBackend(dir), { liveTimers: true });
    const result = await runner.start({
      runId: 'child-timer-run',
      logic: parentMachine,
      waitForTimers: true,
    });
    expect(result.status).toBe('done');
    expect(result.snapshot.context.childOutput).toBe('child-timer-fired');
  });

  test('records @xstate.deadLetter trace entries when an event targets a missing child actor', async () => {
    const dir = await makeTempDir();
    const backend = openFsBackend(dir);
    const machine = createMachine({
      id: 'deadLetterMachine',
      initial: 'idle',
      states: {
        idle: {
          on: {
            FIRE: (_args, enq) => {
              enq.sendTo('nonexistentChild', { type: 'PING' });
              return { target: 'done' };
            },
          },
        },
        done: { type: 'final' },
      },
    });

    const runner = await DurableRunner.open(backend);
    await runner.start({ runId: 'dl-e2e', logic: machine });
    await runner.send('dl-e2e', machine, { type: 'FIRE' });

    const trace = await new JsonlTraceSink({
      runId: 'dl-e2e',
      filePath: backend.layout.traceFile('dl-e2e'),
    }).readAll();
    expect(
      trace.some((entry) => entry.type === '@xstate.deadLetter' && entry.eventType === 'PING'),
    ).toBe(true);
  });
});
