import type { AnyActor } from 'xstate';
import type { DurableCheckpoint } from 'xstate/durable';
import type { HostedChildDescriptor } from './checkpoint-rewrite.ts';

export interface HostedChildInput {
  readonly childRunId: string;
  readonly src: string;
  readonly input?: unknown;
}

export interface HostedCheckpoint extends DurableCheckpoint {
  readonly hostedChildren?: Readonly<Record<string, HostedChildInput>>;
}

export const actorInput = (actor: AnyActor): unknown =>
  'options' in actor ? (actor.options as { input?: unknown }).input : undefined;

export const checkpointChildInputs = (
  descriptors: ReadonlyMap<string, HostedChildDescriptor>,
  inputs: ReadonlyMap<string, unknown>,
): Readonly<Record<string, HostedChildInput>> =>
  Object.fromEntries(
    [...descriptors].map(([id, descriptor]) => [
      id,
      {
        childRunId: descriptor.childRunId,
        src: descriptor.src,
        input: inputs.get(id),
      },
    ]),
  );
