import { extractSelfUsage } from '@zf/durable';
import type { MachineGraph, RunStructure, PublicEvent } from '@zf/client';
import {
  getStateNodes,
  StateMachine,
  type StateValue,
  type AnyActorLogic,
  type InspectionEvent,
} from 'xstate';
import { extractMachineGraph } from '../graph/extract.ts';
import { isRecord } from '../loader/ts-loader.ts';

const cache = new WeakMap<AnyActorLogic, MachineGraph>();
const MAX_STATES = 128;
const MAX_TRANSITIONS = 512;

/** Compute only for explicit topology discovery. Never serialize XState logic or arbitrary metadata. */
export const describeGraph = (logic: AnyActorLogic): { graph?: MachineGraph } => {
  if (!(logic instanceof StateMachine)) {
    return {};
  }
  const previous = cache.get(logic);
  if (previous) {
    return { graph: structuredClone(previous) };
  }
  const { initial, states, graph } = extractMachineGraph(logic, MAX_STATES + 1);
  const visible = states.slice(0, MAX_STATES);
  const ids = new Set(visible.map((state) => state.id));
  const edges = graph.edges.filter((e) => ids.has(e.sourceId) && ids.has(e.targetId));
  const projection: MachineGraph = {
    ...(initial !== undefined && ids.has(initial) ? { initial } : {}),
    states: visible,
    transitions: edges
      .slice(0, MAX_TRANSITIONS)
      .map((e) => ({ source: e.sourceId, target: e.targetId, event: e.data.event })),
    truncated: states.length > MAX_STATES || edges.length > MAX_TRANSITIONS,
  };
  cache.set(logic, projection);
  return { graph: structuredClone(projection) };
};

const activeNodes = (
  logic: AnyActorLogic | undefined,
  state: unknown,
): ReturnType<typeof getStateNodes> => {
  if (!(logic instanceof StateMachine)) {
    return [];
  }
  try {
    return getStateNodes(logic.root, state as StateValue);
  } catch {
    return [];
  }
};

export const describeStructure = (
  logic: AnyActorLogic | undefined,
  snapshot: Record<string, unknown>,
): RunStructure => {
  const active = activeNodes(logic, snapshot['value']);
  const children = snapshot['children'];
  const timers = snapshot['timers'];
  const selfUsage = extractSelfUsage(snapshot);
  return {
    ...(selfUsage ? { selfUsage } : {}),
    nodes: active.map((node) => node.path.join('.')).filter(Boolean),
    tags: [...new Set(active.flatMap((node) => node.tags))],
    children: isRecord(children) ? Object.keys(children) : [],
    ...(Array.isArray(timers) || isRecord(timers)
      ? { timerCount: Object.keys(timers).length }
      : {}),
  };
};

const identity = (event: InspectionEvent): PublicEvent => ({
  type: event.type,
  sessionId: event.actorRef.sessionId ?? 'unknown',
  rootId: event.rootId ?? 'unknown',
  status: event.snapshot?.status ?? 'unknown',
});
export const structuralActivity = (event: InspectionEvent): PublicEvent => {
  const common = identity(event);
  if (event.type === '@xstate.actor') {
    return {
      ...common,
      type: 'START',
      actorId: event.id,
      ...(event.parentRef?.sessionId ? { parentSessionId: event.parentRef.sessionId } : {}),
      ...(typeof event.src === 'string' ? { source: event.src } : {}),
    };
  }
  return {
    ...common,
    type: 'transition',
    eventType: event.eventType,
    steps: event.microsteps.length,
    actions: event.actions.length,
    sent: event.sent.length,
  };
};
