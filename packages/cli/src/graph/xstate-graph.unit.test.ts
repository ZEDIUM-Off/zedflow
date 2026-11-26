import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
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

  test('simulates step-by-step state trajectories with XState transitions', () => {
    const analyzer = new MachineGraphAnalyzer();
    const sim = analyzer.simulate(createDoorMachine(), [{ type: 'OPEN' }, { type: 'LOCK' }]);

    expect(sim.initial).toBe('closed');
    expect(sim.finalValue).toBe('locked');
    expect(sim.finalStatus).toBe('done');
    expect(sim.steps).toHaveLength(3);
    expect(sim.steps[1]?.value).toBe('open');
  });
});
