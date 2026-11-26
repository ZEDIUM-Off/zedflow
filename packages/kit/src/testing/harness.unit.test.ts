import { describe, expect, test } from 'vite-plus/test';
import { setup, types } from 'xstate';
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
});
