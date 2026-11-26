import { getGraphIssues, getShortestPaths, type GraphIssue } from '@statelyai/graph';
import {
  type AnyStateMachine,
  type EventObject,
  initialTransition,
  type StateValue,
  transition,
} from 'xstate';
import { extractMachineGraph } from './extract.ts';
import { type GraphStateSummary, renderMachineDot, renderMachineMermaid } from './renderers.ts';

export type GraphRenderFormat = 'mermaid' | 'dot' | 'json';

export interface GraphAnalyzeOptions {
  readonly maxStates?: number;
}

export interface MachinePathSummary {
  readonly target: string;
  readonly events: readonly string[];
}

export interface MachineGraphAnalysis {
  readonly id: string;
  readonly initial: string | undefined;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly states: readonly GraphStateSummary[];
  readonly issues: readonly GraphIssue[];
  readonly shortestPaths: readonly MachinePathSummary[];
}

export interface SimulationStep {
  readonly index: number;
  readonly event: EventObject | null;
  readonly value: StateValue;
  readonly status: string;
}

export interface MachineSimulationResult {
  readonly id: string;
  readonly initial: StateValue;
  readonly steps: readonly SimulationStep[];
  readonly finalValue: StateValue;
  readonly finalStatus: string;
}

interface SnapshotView {
  readonly value: StateValue;
  readonly status: string;
}

const readSnapshotView = (raw: unknown): SnapshotView => {
  const record = raw as { readonly value?: StateValue; readonly status?: unknown };
  return {
    value: record.value ?? '',
    status: typeof record.status === 'string' ? record.status : 'active',
  };
};

const stepMachine = (
  machine: AnyStateMachine,
  rawCurrent: unknown,
  event: EventObject,
): readonly [unknown, SnapshotView] => {
  const tuple: readonly [unknown, unknown] = transition(
    machine,
    rawCurrent as Parameters<typeof transition>[1],
    event,
  );
  return [tuple[0], readSnapshotView(tuple[0])];
};

export class MachineGraphAnalyzer {
  readonly #defaultMaxStates: number;

  public constructor(defaultMaxStates = 256) {
    this.#defaultMaxStates = defaultMaxStates;
  }

  public analyze(
    machine: AnyStateMachine,
    options: GraphAnalyzeOptions = {},
  ): MachineGraphAnalysis {
    const extracted = extractMachineGraph(machine, options.maxStates ?? this.#defaultMaxStates);
    const issues = getGraphIssues(extracted.graph);
    const rawPaths =
      extracted.initial !== undefined
        ? getShortestPaths(extracted.graph, { from: extracted.initial })
        : [];
    const shortestPaths: MachinePathSummary[] = rawPaths
      .filter((path) => path.steps.length > 0)
      .map((path) => ({
        target: path.steps[path.steps.length - 1]?.edge.targetId ?? '',
        events: path.steps.map((step) => step.edge.label ?? step.edge.data.event),
      }));
    return {
      id: machine.id,
      initial: extracted.initial,
      nodeCount: extracted.graph.nodes.length,
      edgeCount: extracted.graph.edges.length,
      states: extracted.states,
      issues,
      shortestPaths,
    };
  }

  public render(
    machine: AnyStateMachine,
    format: GraphRenderFormat,
    options: GraphAnalyzeOptions = {},
  ): string {
    if (format === 'json') {
      return JSON.stringify(this.analyze(machine, options), null, 2);
    }
    const extracted = extractMachineGraph(machine, options.maxStates ?? this.#defaultMaxStates);
    return format === 'dot' ? renderMachineDot(extracted) : renderMachineMermaid(extracted);
  }

  public simulate(
    machine: AnyStateMachine,
    events: readonly EventObject[],
    input?: unknown,
  ): MachineSimulationResult {
    const initialTuple: readonly [unknown, unknown] = initialTransition(machine, input);
    let rawCurrent: unknown = initialTuple[0];
    let current = readSnapshotView(rawCurrent);
    const initial = current.value;
    const steps: SimulationStep[] = [{ index: 0, event: null, ...current }];
    for (const [idx, event] of events.entries()) {
      if (current.status !== 'active') {
        break;
      }
      [rawCurrent, current] = stepMachine(machine, rawCurrent, event);
      steps.push({ index: idx + 1, event, ...current });
    }
    return {
      id: machine.id,
      initial,
      steps,
      finalValue: current.value,
      finalStatus: current.status,
    };
  }
}
