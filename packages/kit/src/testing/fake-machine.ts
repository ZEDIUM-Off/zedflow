import { type AnyActorLogic, type AnyStateMachine, StateMachine } from 'xstate';
import { bindKitActors } from '../paradigm/bind-kit-actors.ts';
import {
  createFakeKitActors,
  type FakeKitActorsOptions,
  type FakeKitActorsResult,
} from './fakes.ts';

export type ChildMachineOverride =
  | AnyActorLogic
  | { readonly real: true; readonly fakes: FakeKitActorsOptions };

export interface FakeMachineOverrides extends FakeKitActorsOptions {
  readonly children?: Readonly<Record<string, ChildMachineOverride>>;
}

export interface FakeMachineResult<TMachine extends AnyStateMachine> {
  readonly machine: TMachine;
  readonly fakes: FakeKitActorsResult;
  readonly childFakes: Readonly<Record<string, FakeKitActorsResult>>;
}

const readChild = (machine: AnyStateMachine, name: string): AnyActorLogic => {
  const original = machine.sources.actors[name];
  if (original === undefined) {
    throw new Error(`Unknown child actor "${name}"`);
  }
  return original;
};

const bindChildren = (
  machine: AnyStateMachine,
  overrides: FakeMachineOverrides,
): { actors: Record<string, AnyActorLogic>; childFakes: Record<string, FakeKitActorsResult> } => {
  const actors: Record<string, AnyActorLogic> = {};
  const childFakes: Record<string, FakeKitActorsResult> = {};
  for (const [name, override] of Object.entries(overrides.children ?? {})) {
    const original = readChild(machine, name);
    if ('real' in override) {
      if (!(original instanceof StateMachine)) {
        throw new Error(`Child actor "${name}" is not a state machine`);
      }
      const fakes = createFakeKitActors(override.fakes);
      childFakes[name] = fakes;
      actors[name] = bindKitActors(original, fakes.actors);
    } else {
      actors[name] = override;
    }
  }
  return { actors, childFakes };
};

// Create a fresh result for each run: scripted queues and recordings belong to this call.
export function fakeMachine<TMachine extends AnyStateMachine>(
  machine: TMachine,
  overrides?: FakeMachineOverrides,
): FakeMachineResult<TMachine>;
export function fakeMachine(
  machine: AnyStateMachine,
  overrides: FakeMachineOverrides = {},
): FakeMachineResult<AnyStateMachine> {
  const fakes = createFakeKitActors(overrides);
  const { actors, childFakes } = bindChildren(machine, overrides);
  const bound = machine.provide({ actors });
  return { machine: bindKitActors(bound, fakes.actors), fakes, childFakes };
}
