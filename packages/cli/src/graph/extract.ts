import { createGraph } from '@statelyai/graph';
import type { AnyStateMachine } from 'xstate';
import { type DirectedGraphNode, getInitialStateNodes, toDirectedGraph } from 'xstate/graph';
import type { ExtractedMachineGraph, GraphStateSummary } from './renderers.ts';

interface GraphEdgeConfig {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly label: string;
  readonly data: { readonly event: string };
}

const nodePathId = (node: DirectedGraphNode['stateNode']): string =>
  node.path.length > 0 ? node.path.join('.') : node.key;

const collectDirectedNodes = (
  root: DirectedGraphNode,
  maxStates: number,
): readonly DirectedGraphNode[] => {
  const result: DirectedGraphNode[] = [];
  const queue: DirectedGraphNode[] = [...root.children];
  while (queue.length > 0 && result.length < maxStates) {
    const current = queue.shift();
    if (current === undefined) {
      break;
    }
    result.push(current);
    queue.push(...current.children);
  }
  return result;
};

const summarizeNode = (node: DirectedGraphNode): GraphStateSummary => ({
  id: nodePathId(node.stateNode),
  type: node.stateNode.type,
  events: [...node.stateNode.transitions.keys()],
  invokes: node.stateNode.invoke.map((entry) => entry.id),
});

const collectNodeEdges = (
  node: DirectedGraphNode,
  knownIds: ReadonlySet<string>,
  offset: number,
): GraphEdgeConfig[] => {
  const sourceId = nodePathId(node.stateNode);
  const edges: GraphEdgeConfig[] = [];
  for (const edge of node.edges) {
    const targetId = nodePathId(edge.target);
    if (!knownIds.has(targetId)) {
      continue;
    }
    const eventType = edge.label.text.length > 0 ? edge.label.text : 'always';
    edges.push({
      id: `${sourceId}|${eventType}|${targetId}|${String(offset + edges.length)}`,
      sourceId,
      targetId,
      label: eventType,
      data: { event: eventType },
    });
  }
  return edges;
};

const resolveInitialStateId = (
  machine: AnyStateMachine,
  knownIds: ReadonlySet<string>,
  fallback: string | undefined,
): string | undefined => {
  for (const node of getInitialStateNodes(machine.root)) {
    if (node.path.length === 0) {
      continue;
    }
    const id = nodePathId(node);
    if (knownIds.has(id)) {
      return id;
    }
  }
  return fallback;
};

export const extractMachineGraph = (
  machine: AnyStateMachine,
  maxStates: number,
): ExtractedMachineGraph => {
  const directed = toDirectedGraph(machine);
  const rawNodes = collectDirectedNodes(directed, maxStates);
  const states = rawNodes.map(summarizeNode);
  const knownIds = new Set(states.map((state) => state.id));
  const initial = resolveInitialStateId(machine, knownIds, states[0]?.id);
  const edges = rawNodes.reduce<GraphEdgeConfig[]>(
    (acc, node) => [...acc, ...collectNodeEdges(node, knownIds, acc.length)],
    [],
  );
  return {
    graph: createGraph<GraphStateSummary, { readonly event: string }>({
      id: machine.id,
      nodes: states.map((state) => ({ id: state.id, label: state.id, data: state })),
      edges,
    }),
    initial,
    states,
    diagnostics: directed.analysis.diagnostics,
  };
};
