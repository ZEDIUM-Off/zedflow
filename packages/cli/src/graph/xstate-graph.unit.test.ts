import { describe, expect, test } from 'vite-plus/test';
import { createAsyncLogic, createMachine } from 'xstate';
import { MachineGraphAnalyzer } from './xstate-graph.ts';

const createDoorMachine = () =>
  createMachine({
    id: 'door',
    initial: 'closed',
    states: {
      closed: { on: { OPEN: { target: 'open' } } },
      open: { on: { LOCK: { target: 'locked' } } },
      locked: { type: 'final' },
    },
  });

describe('MachineGraphAnalyzer', () => {
  test('analyzes states, issues, and shortest paths using @statelyai/graph', () => {
    const analyzer = new MachineGraphAnalyzer();
    const analysis = analyzer.analyze(createDoorMachine());

    expect(analysis.id).toBe('door');
    expect(analysis.initial).toBe('closed');
    expect(analysis.nodeCount).toBe(3);
    expect(analysis.edgeCount).toBe(2);
    expect(analysis.issues).toEqual([]);
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.shortestPaths).toEqual([
      { target: 'open', events: ['OPEN'] },
      { target: 'locked', events: ['OPEN', 'LOCK'] },
    ]);
  });

  test('renders mermaid, dot, and json formats cleanly', () => {
    const analyzer = new MachineGraphAnalyzer();
    const machine = createDoorMachine();

    expect(analyzer.render(machine, 'mermaid')).toContain('stateDiagram-v2');
    expect(analyzer.render(machine, 'dot')).toContain('digraph "door"');
    const json = JSON.parse(analyzer.render(machine, 'json')) as { id: string; nodeCount: number };
    expect(json.id).toBe('door');
    expect(json.nodeCount).toBe(3);
  });

  test('simulates step-by-step state trajectories and records snapshot.check statuses', () => {
    const gatedMachine = createMachine({
      id: 'gated',
      initial: 'closed',
      states: {
        closed: {
          on: {
            OPEN: ({ event, reject }) =>
              (event as { key?: string }).key === 'ok'
                ? { target: 'open' }
                : reject([{ type: 'badKey' }]),
          },
        },
        open: { on: { LOCK: { target: 'locked' } } },
        locked: { type: 'final' },
      },
    });
    const analyzer = new MachineGraphAnalyzer();
    const sim = analyzer.simulate(gatedMachine, [
      { type: 'NOOP' },
      { type: 'OPEN', key: 'nope' },
      { type: 'OPEN', key: 'ok' },
      { type: 'LOCK' },
    ]);

    expect(sim.initial).toBe('closed');
    expect(sim.finalValue).toBe('locked');
    expect(sim.finalStatus).toBe('done');
    expect(sim.steps[1]?.check).toEqual({ status: 'unhandled' });
    expect(sim.steps[2]?.check).toMatchObject({ status: 'rejected' });
    expect(sim.steps[3]?.check).toEqual({ status: 'accepted' });
    expect(sim.steps[4]?.check).toEqual({ status: 'accepted' });
  });

  test('simulates machines with invoked actors without executing side effects', () => {
    let executed = false;
    const worker = createAsyncLogic({
      id: 'fetch',
      run: async () => {
        executed = true;
        return 'real-result';
      },
    });
    const machine = createMachine({
      id: 'invoker',
      initial: 'running',
      states: {
        running: {
          invoke: {
            id: 'fetch',
            src: worker,
            onDone: { target: 'done' },
          },
        },
        done: { type: 'final' },
      },
    });

    const analyzer = new MachineGraphAnalyzer();
    const sim = analyzer.simulate(machine, [
      { type: 'xstate.done.actor', actorId: 'fetch', output: 'mocked' },
    ]);
    expect(executed).toBe(false);
    expect(sim.initial).toBe('running');
    expect(sim.finalValue).toBe('done');
    expect(sim.finalStatus).toBe('done');
  });
});
