import { describe, expect, test } from 'vite-plus/test';
import { createAsyncLogic, createMachine, setup, types, type SnapshotFrom } from 'xstate';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { DurableRunner } from './runner.ts';

const waitingChild = createMachine({
  id: 'worker',
  initial: 'waiting',
  states: { waiting: { on: { FINISH: { target: 'done' } } }, done: { type: 'final', output: 42 } },
});

const invokingParent = setup({ actors: { worker: waitingChild } }).createMachine({
  id: 'parent',
  initial: 'working',
  states: {
    working: {
      invoke: { id: 'worker', src: 'worker', onDone: { target: 'done' } },
      on: {
        FINISH: (_args, enq) => {
          enq.sendTo('worker', { type: 'FINISH' });
        },
      },
    },
    done: { type: 'final' },
  },
});

describe('ChildMachineHost native hosting', () => {
  test('parks independently and reattaches on resume before forwarding sendTo and onDone', async () => {
    const backend = new MemoryCheckpointBackend();
    const runner = new DurableRunner({ backend });
    const started = await runner.start({ runId: 'native', logic: invokingParent });
    expect(started.status).toBe('waiting');
    expect(await backend.list()).toHaveLength(2);
    expect((await runner.index.childrenOf('native'))[0]?.childActorId).toBe('worker');
    const result = await runner.send('native', invokingParent, { type: 'FINISH' });
    expect(result.status).toBe('done');
    expect((await runner.index.childrenOf('native'))[0]?.status).toBe('done');
  });

  test('passes registered child input and emits native onSnapshot updates', async () => {
    const child = setup({
      schemas: { input: types<{ count: number }>(), context: types<{ count: number }>() },
    }).createMachine({
      id: 'inputChild',
      context: ({ input }) => ({ count: input.count }),
      initial: 'open',
      states: { open: {} },
    });
    const parent = setup({
      actors: { child },
      schemas: { context: types<{ count: number }>() },
    }).createMachine({
      id: 'snapshotParent',
      context: { count: 0 },
      initial: 'open',
      states: {
        open: {
          invoke: {
            id: 'child',
            src: 'child',
            input: { count: 7 },
            onSnapshot: ({ event }) => ({
              context: { count: (event.snapshot as SnapshotFrom<typeof child>).context.count },
            }),
          },
        },
      },
    });
    const runner = new DurableRunner({ backend: new MemoryCheckpointBackend() });
    const result = await runner.start({ runId: 'snapshots', logic: parent });
    expect(result.snapshot.context.count).toBe(7);
    const resumed = await runner.resume('snapshots', parent);
    expect(resumed.snapshot.context.count).toBe(7);
  });

  test('supports enq.spawn and stopChild without completing the parent', async () => {
    const parent = setup({ actors: { worker: waitingChild } }).createMachine({
      id: 'spawning',
      initial: 'open',
      states: {
        open: {
          entry: (_args, enq) => {
            enq.spawn('worker', { id: 'spawned' });
          },
          on: {
            STOP: ({ children }, enq) => {
              enq.stop(children['spawned']);
            },
          },
        },
      },
    });
    const runner = new DurableRunner({ backend: new MemoryCheckpointBackend() });
    await runner.start({ runId: 'spawn', logic: parent });
    const result = await runner.send('spawn', parent, { type: 'STOP' });
    expect(result.status).toBe('waiting');
    expect(Object.keys(result.snapshot.children)).toEqual([]);
    expect((await runner.index.childrenOf('spawn'))[0]?.status).toBe('stopped');
  });

  test('rejects inline StateMachine src before saving or running the child', async () => {
    const parent = createMachine({
      id: 'inline',
      initial: 'open',
      states: {
        open: { invoke: { src: waitingChild } },
      },
    });
    const backend = new MemoryCheckpointBackend();
    await expect(
      new DurableRunner({ backend }).start({ runId: 'inline', logic: parent }),
    ).rejects.toThrow(/registered string src/);
    expect(await backend.list()).toEqual([]);
  });

  test('delivers child error snapshots through native onError', async () => {
    const child = setup({
      actors: {
        fail: createAsyncLogic({
          run: async () => {
            throw new Error('child failed');
          },
        }),
      },
    }).createMachine({
      id: 'broken',
      initial: 'open',
      states: { open: { invoke: { src: 'fail' } } },
    });
    const parent = setup({ actors: { child } }).createMachine({
      id: 'errorParent',
      initial: 'open',
      states: {
        open: { invoke: { id: 'child', src: 'child', onError: { target: 'failed' } } },
        failed: { type: 'final' },
      },
    });
    const runner = new DurableRunner({ backend: new MemoryCheckpointBackend() });
    const result = await runner.start({ runId: 'child-error', logic: parent });
    expect(result.snapshot.value).toBe('failed');
  });

  test('reattaches a nested child tree and relays events down every level', async () => {
    const middle = setup({ actors: { worker: waitingChild } }).createMachine({
      id: 'middle',
      initial: 'open',
      states: {
        open: {
          invoke: { id: 'worker', src: 'worker', onDone: { target: 'done' } },
          on: {
            FINISH: (_args, enq) => {
              enq.sendTo('worker', { type: 'FINISH' });
            },
          },
        },
        done: { type: 'final' },
      },
    });
    const root = setup({ actors: { middle } }).createMachine({
      id: 'root',
      initial: 'open',
      states: {
        open: {
          invoke: { id: 'middle', src: 'middle', onDone: { target: 'done' } },
          on: {
            FINISH: (_args, enq) => {
              enq.sendTo('middle', { type: 'FINISH' });
            },
          },
        },
        done: { type: 'final' },
      },
    });
    const backend = new MemoryCheckpointBackend();
    const runner = new DurableRunner({ backend });
    expect((await runner.start({ runId: 'nested', logic: root })).status).toBe('waiting');
    expect(await backend.list()).toHaveLength(3);
    expect((await runner.send('nested', root, { type: 'FINISH' })).status).toBe('done');
    expect((await runner.index.list()).map((entry) => entry.status)).toEqual([
      'done',
      'done',
      'done',
    ]);
  });

  test('allocates a distinct child run when the same actor id is invoked again after restore', async () => {
    const parent = setup({ actors: { worker: waitingChild } }).createMachine({
      id: 'reinvoking',
      initial: 'open',
      states: {
        open: {
          invoke: { id: 'worker', src: 'worker', onDone: { target: 'finished' } },
          on: {
            FINISH: (_args, enq) => {
              enq.sendTo('worker', { type: 'FINISH' });
            },
          },
        },
        finished: { on: { AGAIN: { target: 'open' } } },
      },
    });
    const runner = new DurableRunner({ backend: new MemoryCheckpointBackend() });
    await runner.start({ runId: 'reinvoke', logic: parent });
    expect((await runner.send('reinvoke', parent, { type: 'FINISH' })).snapshot.value).toBe(
      'finished',
    );
    expect((await runner.send('reinvoke', parent, { type: 'AGAIN' })).snapshot.value).toBe('open');
    expect(await runner.index.childrenOf('reinvoke')).toHaveLength(2);
    expect((await runner.send('reinvoke', parent, { type: 'FINISH' })).snapshot.value).toBe(
      'finished',
    );
  });

  test('rejects inline enq.spawn with an actionable registration diagnostic', async () => {
    const parent = createMachine({
      id: 'inlineSpawn',
      initial: 'open',
      states: {
        open: {
          entry: (_args, enq) => {
            enq.spawn(waitingChild, { id: 'worker' });
          },
        },
      },
    });
    const backend = new MemoryCheckpointBackend();
    await expect(
      new DurableRunner({ backend }).start({ runId: 'inline-spawn', logic: parent }),
    ).rejects.toThrow(/setup\(\{ actors \}\)/);
    expect(await backend.list()).toEqual([]);
  });
});
