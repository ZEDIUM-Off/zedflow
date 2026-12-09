import { createHash } from 'node:crypto';
import { type AnyActor, type AnyActorLogic, type AnyStateMachine, StateMachine } from 'xstate';
import type { HostedChildDescriptor } from './checkpoint-rewrite.ts';

export const childRunId = (parentRunId: string, actor: AnyActor, transitionIndex: number): string =>
  `child-${createHash('sha256')
    .update(JSON.stringify([parentRunId, actor.id, actor.sessionId, transitionIndex]))
    .digest('hex')}`;

export const machineLogic = (actor: AnyActor): AnyStateMachine | undefined =>
  'logic' in actor && actor.logic instanceof StateMachine ? actor.logic : undefined;

const registeredSource = (logic: AnyActorLogic, actor: AnyActor): string => {
  const src = actor.src;
  if (
    typeof src !== 'string' ||
    src.length === 0 ||
    !(logic instanceof StateMachine) ||
    logic.sources.actors[src] === undefined
  ) {
    throw new Error(
      `Durable child StateMachine "${actor.id}" requires a registered string src. Register it in setup({ actors }) and invoke/spawn by that key.`,
    );
  }
  return src;
};

export const actorIncarnation = (actor: AnyActor): string => {
  if (actor.sessionId === undefined) {
    throw new Error(`Durable child "${actor.id}" has no incarnation`);
  }
  return actor.sessionId;
};

export const describeHostedChild = (
  parentRunId: string,
  logic: AnyActorLogic,
  actor: AnyActor,
  transitionIndex: number,
): HostedChildDescriptor => {
  return {
    childActorId: actor.id,
    childRunId: childRunId(parentRunId, actor, transitionIndex),
    address: actor.address,
    src: registeredSource(logic, actor),
    incarnation: actorIncarnation(actor),
    ...('_syncSnapshot' in actor && actor._syncSnapshot === true ? { syncSnapshot: true } : {}),
    ...('_invoked' in actor && actor._invoked === true ? { invoked: true } : {}),
    ...(actor.registryKey !== undefined ? { registryKey: actor.registryKey } : {}),
  };
};

export const snapshotChildren = (snapshot: unknown): readonly AnyActor[] => {
  if (typeof snapshot !== 'object' || snapshot === null || !('children' in snapshot)) {
    return [];
  }
  return Object.values(snapshot.children as Record<string, AnyActor>);
};
