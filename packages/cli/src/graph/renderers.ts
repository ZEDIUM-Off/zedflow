import { createGraph, type Graph } from '@statelyai/graph';
import {
  type MermaidStateGraph,
  type StateEdgeData,
  type StateNodeData,
  toMermaidState,
} from '@statelyai/graph/mermaid';

export interface GraphStateSummary {
  readonly id: string;
  readonly type: string;
  readonly events: readonly string[];
  readonly invokes: readonly string[];
}

export interface GraphDiagnostic {
  readonly code: string;
  readonly stateId: string;
  readonly eventType: string;
  readonly message: string;
}

export interface ExtractedMachineGraph {
  readonly graph: Graph<GraphStateSummary, { readonly event: string }>;
  readonly initial: string | undefined;
  readonly states: readonly GraphStateSummary[];
  readonly diagnostics: readonly GraphDiagnostic[];
}

interface MermaidNodeEntry {
  readonly id: string;
  readonly label?: string;
  readonly data: StateNodeData;
}

interface MermaidEdgeEntry {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly label?: string;
  readonly data: StateEdgeData;
}

const sanitizeMermaidId = (id: string): string => id.replace(/[^a-zA-Z0-9_]/g, '_');

const escapeDot = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

const appendStateNodes = (
  states: readonly GraphStateSummary[],
  nodes: MermaidNodeEntry[],
  edges: MermaidEdgeEntry[],
): void => {
  if (states.some((state) => state.type === 'final')) {
    nodes.push({ id: '__end__', data: { isEnd: true } });
  }
  for (const state of states) {
    const safeId = sanitizeMermaidId(state.id);
    nodes.push({ id: safeId, label: state.id, data: {} });
    if (state.type === 'final') {
      edges.push({ id: `${safeId}->__end__`, sourceId: safeId, targetId: '__end__', data: {} });
    }
  }
};

const toMermaidGraph = (extracted: ExtractedMachineGraph): MermaidStateGraph => {
  const nodes: MermaidNodeEntry[] = [];
  const edges: MermaidEdgeEntry[] = [];
  if (extracted.initial !== undefined) {
    nodes.push({ id: '__start__', data: { isStart: true } });
    edges.push({
      id: '__start__->initial',
      sourceId: '__start__',
      targetId: sanitizeMermaidId(extracted.initial),
      data: {},
    });
  }
  appendStateNodes(extracted.states, nodes, edges);
  for (const edge of extracted.graph.edges) {
    const edgeLabel = typeof edge.label === 'string' ? edge.label : edge.data.event;
    edges.push({
      id: edge.id,
      sourceId: sanitizeMermaidId(edge.sourceId),
      targetId: sanitizeMermaidId(edge.targetId),
      label: edgeLabel,
      data: {},
    });
  }
  return createGraph({
    id: extracted.graph.id,
    data: { diagramType: 'stateDiagram' },
    nodes,
    edges,
  });
};

export const renderMachineMermaid = (extracted: ExtractedMachineGraph): string =>
  toMermaidState(toMermaidGraph(extracted));

export const renderMachineDot = (extracted: ExtractedMachineGraph): string => {
  const lines: string[] = [`digraph "${escapeDot(extracted.graph.id)}" {`];
  for (const node of extracted.graph.nodes) {
    const shape = node.data.type === 'final' ? 'doublecircle' : 'box';
    lines.push(`  "${escapeDot(node.id)}" [shape=${shape}];`);
  }
  for (const edge of extracted.graph.edges) {
    const edgeLabel = typeof edge.label === 'string' ? edge.label : edge.data.event;
    lines.push(
      `  "${escapeDot(edge.sourceId)}" -> "${escapeDot(edge.targetId)}" [label="${escapeDot(edgeLabel)}"];`,
    );
  }
  lines.push('}');
  return lines.join('\n');
};
