import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { extractMachineGraph } from './extract.ts';

describe('extractMachineGraph', () => {
  test('extracts states, initial state, and edges from an XState v6 machine', () => {
    const machine = createMachine({
      id: 'traffic',
      initial: 'green',
      states: {
        green: { on: { NEXT: { target: 'yellow' } } },
        yellow: { on: { NEXT: { target: 'red' } } },
        red: { type: 'final' },
      },
    });

    const extracted = extractMachineGraph(machine, 16);
    expect(extracted.initial).toBe('green');
    expect(extracted.states.map((state) => state.id)).toEqual(['green', 'yellow', 'red']);
    expect(extracted.graph.nodes).toHaveLength(3);
    expect(extracted.graph.edges).toHaveLength(2);
  });

  test('respects maxStates bound when extracting states', () => {
    const machine = createMachine({
      id: 'bounded',
      initial: 'a',
      states: {
        a: { on: { GO: { target: 'b' } } },
        b: { on: { GO: { target: 'c' } } },
        c: {},
      },
    });

    const extracted = extractMachineGraph(machine, 2);
    expect(extracted.states).toHaveLength(2);
    expect(extracted.graph.edges).toHaveLength(1);
  });

  test('surfaces xstate/graph dynamic-target diagnostics and always transitions', () => {
    const machine = createMachine({
      id: 'dynamic',
      initial: 'start',
      states: {
        start: {
          on: {
            ROUTE: () => ({ target: 'next' }),
          },
        },
        next: {
          always: { target: 'done' },
        },
        done: { type: 'final' },
      },
    });

    const extracted = extractMachineGraph(machine, 16);
    expect(extracted.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'dynamic-target',
          stateId: 'dynamic.start',
          eventType: 'ROUTE',
        }),
      ]),
    );
    expect(extracted.graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceId: 'next', targetId: 'done', label: 'always' }),
      ]),
    );
  });

  test('resolves initial states via getInitialStateNodes for parallel root machines', () => {
    const parallelMachine = createMachine({
      id: 'workspace',
      type: 'parallel',
      states: {
        editor: {
          initial: 'clean',
          states: { clean: { on: { EDIT: { target: 'dirty' } } }, dirty: {} },
        },
        sync: {
          initial: 'idle',
          states: { idle: { on: { SYNC: { target: 'pushing' } } }, pushing: {} },
        },
      },
    });

    const extracted = extractMachineGraph(parallelMachine, 16);
    expect(extracted.initial).toBe('editor');
    expect(extracted.states.map((state) => state.id)).toEqual(
      expect.arrayContaining(['editor', 'sync', 'editor.clean', 'sync.idle']),
    );
  });
});
