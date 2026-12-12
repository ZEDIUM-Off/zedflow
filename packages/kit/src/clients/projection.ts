import type { ActorSnapshot, ActorStatus, PublicEvent } from '@zf/client';
import type { z } from 'zod';
import { clientValue, type ClientValue } from './immutable.ts';

interface Projection<Native, State, Data> {
  readonly snapshot: z.ZodType<Native>;
  readonly state: (native: Native) => State;
  readonly status: (native: Native) => ActorStatus;
  readonly project: (native: Native) => Data;
}

export const clientProjection =
  <Native, State, Data>(input: Projection<Native, State, Data>) =>
  (snapshot: unknown): Omit<ActorSnapshot<ClientValue<State>, ClientValue<Data>>, 'version'> => {
    const native = input.snapshot.parse(snapshot);
    return clientValue({
      state: input.state(native),
      status: input.status(native),
      data: input.project(native),
    });
  };

export const emittedProjection = <Emitted extends PublicEvent>(
  project: ((event: unknown) => Emitted | undefined) | undefined,
): ((event: unknown) => Emitted | undefined) | undefined =>
  project
    ? (event) => {
        const projected = project(event);
        return projected === undefined ? undefined : (clientValue(projected) as Emitted);
      }
    : undefined;
