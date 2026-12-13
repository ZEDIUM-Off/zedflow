import type { ModelCatalog } from '@zf/ai';
import type { ModelCatalogConfig } from '@zf/config';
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

const bindAgentCatalog = (
  current: AgentMachine,
  catalog: ModelCatalog | undefined,
  policy: ModelCatalogConfig | undefined,
): AgentMachine => {
  if (current.modelCatalog === undefined) {
    return catalog ? current.configure({ catalog }) : current;
  }
  return policy ? current.configure({ modelCatalog: policy }) : current;
};

/** Bind only the agent's runtime host catalog; never serialize it as configuration. */
export const bindMachineCatalog = (
  logic: AnyActorLogic,
  catalog: ModelCatalog | undefined,
  policy?: ModelCatalogConfig,
): AnyActorLogic => {
  if (!catalog && !policy) {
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
      ? bindAgentCatalog(current, catalog, policy)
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
