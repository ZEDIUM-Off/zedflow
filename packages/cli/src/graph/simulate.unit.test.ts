import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { simulateMachine } from './simulate.ts';

describe('simulateMachine', () => {
  test('captures initial invariant violations without throwing', () => {
    const brokenInit = createMachine({
      id: 'brokenInit',
      context: { count: -1 },
      invariants: {
        nonNegative: ({ snapshot }) => snapshot.context.count >= 0,
      },
      initial: 'idle',
      states: { idle: {} },
    });

    const result = simulateMachine(brokenInit, [{ type: 'PING' }]);
    expect(result.finalStatus).toBe('error');
    expect(result.steps).toHaveLength(1);
    expect(result.violation).toMatchObject({
      kind: 'invariant',
      assertion: 'nonNegative',
      machineId: 'brokenInit',
    });
  });

  test('stops after a final state and records each step status', () => {
    const simple = createMachine({
      id: 'simple',
      initial: 'open',
      states: {
        open: { on: { CLOSE: { target: 'closed' } } },
        closed: { type: 'final' },
      },
    });

    const result = simulateMachine(simple, [{ type: 'CLOSE' }, { type: 'AFTER_DONE' }]);
    expect(result.initial).toBe('open');
    expect(result.finalValue).toBe('closed');
    expect(result.finalStatus).toBe('done');
    expect(result.steps).toHaveLength(2);
    expect(result.violation).toBeUndefined();
  });
});
