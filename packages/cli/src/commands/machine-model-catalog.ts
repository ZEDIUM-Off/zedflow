import type { ModelCatalog } from '@zf/ai';
import type { AgentMachine } from '@zf/machines/agent';
import { StateMachine, type AnyActorLogic, type AnyStateMachine } from 'xstate';
import { isRecord } from '../loader/ts-loader.ts';

const bindCatalogChildren = (
  logic: AnyStateMachine,
  bind: (child: AnyActorLogic) => AnyActorLogic,
): AnyActorLogic => {
  const actors: Record<string, AnyActorLogic> = {};
  for (const [name, child] of Object.entries(logic.sources.actors)) {
    const bound = bind(child);
    if (bound !== child) {
      actors[name] = bound;
    }
  }
  return Object.keys(actors).length ? logic.provide({ actors }) : logic;
};

/** Bind only the agent's runtime host catalog; never serialize it as configuration. */
export const bindMachineCatalog = (
  logic: AnyActorLogic,
  catalog: ModelCatalog | undefined,
): AnyActorLogic => {
  if (!catalog) {
    return logic;
  }
  const visited = new Map<AnyActorLogic, AnyActorLogic>();
  const bind = (current: AnyActorLogic): AnyActorLogic => {
    const previous = visited.get(current);
    if (previous) {
      return previous;
    }
    visited.set(current, current);
    const bound = isAgentMachine(current)
      ? current.configure({ catalog })
      : current instanceof StateMachine
        ? bindCatalogChildren(current, bind)
        : current;
    visited.set(current, bound);
    return bound;
  };
  return bind(logic);
};

export const isAgentMachine = (logic: AnyActorLogic): logic is AgentMachine =>
  isRecord(logic) &&
  logic['id'] === 'agent' &&
  isRecord(logic['agentConfig']) &&
  typeof logic['configure'] === 'function';
