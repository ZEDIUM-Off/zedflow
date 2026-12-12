import { bindCodeCall, configureCodeCall, type CodeCallOptions } from '../code/index.ts';
import { type AnyActorLogic, type AnyStateMachine, StateMachine } from 'xstate';
import { createClassifyCallActor } from '../actors/classify-call.ts';
import { createImageCallActor } from '../actors/image-call.ts';
import { createModelCallActor } from '../actors/model-call.ts';
import { createToolCallActor } from '../actors/tool-call.ts';
import type { KitActorKind } from '../actors/types.ts';
import type { KitActors } from './kit-services.ts';

export const KIT_ACTOR_PLACEHOLDER = Symbol.for('zedflow.kit.actorPlaceholder');

const missingActor = (name: KitActorKind): Promise<never> =>
  Promise.reject(new Error(`Kit actor "${name}" is unbound; use bindKitActors(machine, actors)`));

const tagPlaceholder = <T extends AnyActorLogic>(
  logic: T,
  kind: KitActorKind,
): T & { readonly [KIT_ACTOR_PLACEHOLDER]: KitActorKind } =>
  Object.assign(logic, { [KIT_ACTOR_PLACEHOLDER]: kind });

export const modelCall = tagPlaceholder(
  createModelCallActor({ call: () => missingActor('modelCall') }),
  'modelCall',
);
export const classifyCall = tagPlaceholder(
  createClassifyCallActor({ classify: () => missingActor('classifyCall') }),
  'classifyCall',
);
export const imageCall = tagPlaceholder(
  createImageCallActor({ call: () => missingActor('imageCall') }),
  'imageCall',
);
export const toolCall = tagPlaceholder(
  createToolCallActor({ execute: () => missingActor('toolCall') }),
  'toolCall',
);

export const codeCall = Object.assign(tagPlaceholder(configureCodeCall(), 'codeCall'), {
  configure: (options: CodeCallOptions) => tagPlaceholder(configureCodeCall(options), 'codeCall'),
});

const readPlaceholder = (logic: AnyActorLogic): KitActorKind | undefined => {
  if (!(KIT_ACTOR_PLACEHOLDER in logic)) {
    return undefined;
  }
  const kind: unknown = logic[KIT_ACTOR_PLACEHOLDER];
  return kind === 'modelCall' ||
    kind === 'classifyCall' ||
    kind === 'imageCall' ||
    kind === 'codeCall' ||
    kind === 'toolCall'
    ? kind
    : undefined;
};

// XState v6 stores registered actor logic in sources, including child machines.
export function bindKitActors<TMachine extends AnyStateMachine>(
  machine: TMachine,
  actors: Partial<KitActors>,
): TMachine;
export function bindKitActors(
  machine: AnyStateMachine,
  actors: Partial<KitActors>,
): AnyStateMachine {
  const bound: Record<string, AnyActorLogic> = {};
  for (const [name, logic] of Object.entries(machine.sources.actors)) {
    const kind = readPlaceholder(logic);
    const replacement =
      kind === 'codeCall'
        ? bindCodeCall(logic, actors.codeCall)
        : kind === undefined
          ? undefined
          : actors[kind];
    const next =
      replacement ?? (logic instanceof StateMachine ? bindKitActors(logic, actors) : logic);
    if (next !== logic) {
      bound[name] = next;
    }
  }
  return Object.keys(bound).length === 0 ? machine : machine.provide({ actors: bound });
}
