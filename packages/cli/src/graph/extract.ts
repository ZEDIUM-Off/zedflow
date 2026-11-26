import { createGraph } from '@statelyai/graph';
import type { AnyStateMachine } from 'xstate';
import type { ExtractedMachineGraph, GraphStateSummary } from './renderers.ts';

interface StateNodeLike {
  readonly key: string;
  readonly path: readonly string[];
  readonly type: string;
  readonly states: Readonly<Record<string, StateNodeLike>>;
  readonly transitions: ReadonlyMap<
    string,
    readonly { readonly target?: readonly StateNodeLike[] }[]
  >;
  readonly invoke: readonly { readonly id: string }[];
  readonly initial?: { readonly target?: readonly StateNodeLike[] };
}

interface GraphEdgeConfig {
  readonly id: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly label: string;
  readonly data: { readonly event: string };
}

const nodePathId = (node: StateNodeLike): string =>
  node.path.length > 0 ? node.path.join('.') : node.key;

const collectStateNodes = (root: StateNodeLike, maxStates: number): readonly StateNodeLike[] => {
  const result: StateNodeLike[] = [];
  const queue: StateNodeLike[] = Object.values(root.states);
  while (queue.length > 0 && result.length < maxStates) {
    const current = queue.shift();
    if (current === undefined) {
      break;
    }
    result.push(current);
    queue.push(...Object.values(current.states));
  }
  return result;
};

const summarizeNode = (node: StateNodeLike): GraphStateSummary => ({
  id: nodePathId(node),
  type: node.type,
  events: [...node.transitions.keys()],
  invokes: node.invoke.map((entry) => entry.id),
});

const collectNodeEdges = (
  node: StateNodeLike,
  knownIds: ReadonlySet<string>,
  offset: number,
): GraphEdgeConfig[] => {
  const sourceId = nodePathId(node);
  const edges: GraphEdgeConfig[] = [];
  for (const [eventType, defs] of node.transitions.entries()) {
    for (const target of defs.flatMap((def) => def.target ?? [])) {
      const targetId = nodePathId(target);
      if (knownIds.has(targetId)) {
        edges.push({
          id: `${sourceId}|${eventType}|${targetId}|${String(offset + edges.length)}`,
          sourceId,
          targetId,
          label: eventType,
          data: { event: eventType },
        });
      }
    }
  }
  return edges;
};

export const extractMachineGraph = (
  machine: AnyStateMachine,
  maxStates: number,
): ExtractedMachineGraph => {
  const root = machine.root as unknown as StateNodeLike;
  const rawNodes = collectStateNodes(root, maxStates);
  const states = rawNodes.map(summarizeNode);
  const knownIds = new Set(states.map((state) => state.id));
  const initialTarget = root.initial?.target?.[0];
  const initial = initialTarget !== undefined ? nodePathId(initialTarget) : states[0]?.id;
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
  };
};
