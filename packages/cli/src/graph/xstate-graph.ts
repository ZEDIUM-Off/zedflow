import { getGraphIssues, getShortestPaths, type GraphIssue } from '@statelyai/graph';
import type { AnyStateMachine } from 'xstate';
import { extractMachineGraph } from './extract.ts';
import {
  type GraphDiagnostic,
  type GraphStateSummary,
  renderMachineDot,
  renderMachineMermaid,
} from './renderers.ts';
import {
  type ContractViolationSummary,
  type MachineSimulationResult,
  type SimulationEvent,
  type SimulationStep,
  simulateMachine,
} from './simulate.ts';

export type { ContractViolationSummary, MachineSimulationResult, SimulationEvent, SimulationStep };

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
  readonly diagnostics: readonly GraphDiagnostic[];
  readonly shortestPaths: readonly MachinePathSummary[];
}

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
      diagnostics: extracted.diagnostics,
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
    events: readonly SimulationEvent[],
    input?: unknown,
  ): MachineSimulationResult {
    return simulateMachine(machine, events, input);
  }
}
