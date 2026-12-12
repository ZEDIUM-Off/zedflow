import type { ActorSnapshot, ActorSource, CheckResult, PublicEvent, Unsubscribe } from '@zf/client';
import { clientValue } from './immutable.ts';
import type { ClientActor } from './types.ts';
import { subscribeDirectActor } from '@zf/client';

interface Projection<State, Data, Event, Emitted> {
  readonly read: (snapshot: unknown) => Omit<ActorSnapshot<State, Data>, 'version'>;
  readonly parseEvent: (input: unknown) => Event;
  readonly emitted?: (event: unknown) => Emitted | undefined;
}

const hasCheck = (
  snapshot: unknown,
): snapshot is { readonly check: (event: PublicEvent) => CheckResult } =>
  typeof snapshot === 'object' &&
  snapshot !== null &&
  'check' in snapshot &&
  typeof snapshot.check === 'function';

const nativeCheck = <Event extends PublicEvent>(
  actor: ClientActor<Event>,
  event: Event,
): CheckResult => {
  if (actor.check) {
    return actor.check(event);
  }
  const snapshot = actor.getSnapshot();
  return hasCheck(snapshot) ? snapshot.check(event) : { status: 'unknown' };
};

const subscribeEmitted = <Event, Emitted>(
  actor: ClientActor<Event>,
  project: ((event: unknown) => Emitted | undefined) | undefined,
  receive: (event: Emitted) => void,
): Unsubscribe => {
  // Direct attachment observes only this actor's emissions, never arbitrary children.
  const subscription = project
    ? actor.on?.('*', (event) => {
        try {
          const projected = project(event);
          if (projected !== undefined) {
            receive(projected);
          }
        } catch {
          /* Invalid notifications do not interrupt the actor. */
        }
      })
    : undefined;
  return () => subscription?.unsubscribe();
};

const versioned = <State, Data>(
  project: (snapshot: unknown) => Omit<ActorSnapshot<State, Data>, 'version'>,
) => {
  let previous: string | undefined;
  let latest: ActorSnapshot<State, Data>;
  let version = 0;
  return (native: unknown): ActorSnapshot<State, Data> => {
    const projected = project(native);
    const key = JSON.stringify(projected);
    if (!latest || key !== previous) {
      latest = Object.freeze({ ...projected, version: version++ });
      previous = key;
    }
    return latest;
  };
};

/** Versions belong to this attachment; subscriptions never start or stop the actor. */
export const clientSource = <State, Data, Event extends PublicEvent, Emitted>(
  actor: ClientActor<Event>,
  projection: Projection<State, Data, Event, Emitted>,
): ActorSource<State, Event, Emitted, Data> => {
  const read = versioned(projection.read);
  return {
    getSnapshot: () => read(actor.getSnapshot()),
    subscribe: (receive) => subscribeDirectActor(actor, (snapshot) => receive(read(snapshot))),
    send: (event) => actor.send(projection.parseEvent(event)),
    check: (event) => clientValue(nativeCheck(actor, projection.parseEvent(event))),
    subscribeEmitted: (receive) => subscribeEmitted(actor, projection.emitted, receive),
  };
};
