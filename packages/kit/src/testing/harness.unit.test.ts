import { describe, expect, test } from 'vite-plus/test';
import { createAsyncLogic, setup, types } from 'xstate';
import { classifyCall } from '../paradigm/bind-kit-actors.ts';
import { createFakeKitActors } from './fakes.ts';
import { MachineTestHarness } from './harness.ts';

describe('MachineTestHarness', () => {
  test('captures trajectory, inspection events, correlated records, and asserts output', async () => {
    const machine = setup({
      schemas: {
        input: types<{ startCount: number }>(),
        context: types<{ count: number }>(),
        events: { NEXT: types<Record<string, never>>() },
        output: types<{ finalCount: number }>(),
      },
    }).createMachine({
      id: 'counter',
      context: ({ input }) => ({ count: input.startCount }),
      initial: 'idle',
      states: {
        idle: {
          on: {
            NEXT: ({ context }) => ({ target: 'done', context: { count: context.count + 1 } }),
          },
        },
        done: {
          type: 'final',
          output: ({ context }) => ({ finalCount: context.count }),
        },
      },
    });

    const harness = new MachineTestHarness(machine, {
      input: { startCount: 4 },
      runId: 'r-1',
      machineId: 'counter',
    }).start();

    expect(harness.snapshot().value).toBe('idle');
    harness.send({ type: 'NEXT' });
    const output = await harness.waitForDone();

    expect(output).toEqual({ finalCount: 5 });
    expect(harness.trajectory).toEqual(['idle', 'done']);
    expect(harness.inspectionEvents.length).toBeGreaterThan(0);
    expect(harness.correlator.records().length).toBe(harness.inspectionEvents.length);
    harness.assertVisited('idle');
    harness.assertVisited('done');
    harness.assertOutput({ finalCount: 5 });
    expect(() => harness.assertVisited('missing')).toThrow(/Expected machine to visit/);
    expect(() => harness.assertOutput({ finalCount: 99 })).toThrow(/Output mismatch/);
    harness.stop();
  });

  test('records unhandled events via XState onUnhandledEvent', () => {
    const machine = setup({
      schemas: {
        events: {
          START: types<Record<string, never>>(),
          NOOP: types<Record<string, never>>(),
        },
      },
    }).createMachine({
      id: 'unhandled',
      initial: 'idle',
      states: {
        idle: { on: { START: { target: 'active' } } },
        active: {},
      },
    });

    const harness = new MachineTestHarness(machine).start();
    harness.send({ type: 'NOOP' });
    expect(harness.unhandledEvents).toHaveLength(1);
    expect(harness.unhandledEvents[0]?.event).toEqual({ type: 'NOOP' });
    expect(harness.unhandledEvents[0]?.snapshot.value).toBe('idle');
    harness.send({ type: 'START' });
    expect(harness.unhandledEvents).toHaveLength(1);
    harness.stop();
  });

  test('supports XState simulate mode to complete a pending invoked child deterministically', () => {
    let aborted = false;
    const machine = setup({
      schemas: {
        context: types<{ result: string }>(),
        output: types<{ result: string }>(),
      },
      actors: {
        fetchData: createAsyncLogic<string>({
          run: ({ signal }) =>
            new Promise<string>(() => {
              signal.addEventListener('abort', () => {
                aborted = true;
              });
            }),
        }),
      },
    }).createMachine({
      id: 'simulated',
      context: { result: '' },
      initial: 'loading',
      states: {
        loading: {
          invoke: {
            id: 'loader',
            src: 'fetchData',
            onDone: ({ output }) => ({ target: 'done', context: { result: output } }),
          },
        },
        done: {
          type: 'final',
          output: ({ context }) => ({ result: context.result }),
        },
      },
    });

    const harness = new MachineTestHarness(machine, { simulate: true }).start();
    expect(harness.snapshot().value).toBe('loading');
    expect(harness.actor.simulate).toBeDefined();
    harness.actor.simulate?.childDone({ id: 'loader', output: 'stubbed' });
    expect(harness.snapshot().value).toBe('done');
    harness.assertOutput({ result: 'stubbed' });
    expect(aborted).toBe(true);
    harness.stop();
  });
});

test('MachineTestHarness binds fake kit actors recursively for real children', async () => {
  const child = setup({ actors: { classifyCall } }).createMachine({
    initial: 'calling',
    states: {
      calling: {
        invoke: {
          src: 'classifyCall',
          input: { modelRef: 'fake/model', prompt: '?', labels: ['yes'] },
          onDone: { target: 'done' },
        },
      },
      done: { type: 'final' },
    },
  });
  const parent = setup({ actors: { child } }).createMachine({
    initial: 'running',
    states: {
      running: { invoke: { src: 'child', onDone: { target: 'done' } } },
      done: { type: 'final', output: 'complete' },
    },
  });
  const fake = createFakeKitActors({ classifyResponses: [{ label: 'yes' }] });
  const harness = new MachineTestHarness(parent, { actors: fake.actors }).start();
  await expect(harness.waitForDone()).resolves.toBe('complete');
  expect(fake.classifyCaller.calls).toHaveLength(1);
  expect(child.sources.actors['classifyCall']).toBe(classifyCall);
  harness.stop();
});
