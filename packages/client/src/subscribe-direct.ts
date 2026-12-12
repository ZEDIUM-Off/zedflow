import type { Unsubscribe } from './readable.ts';
import type { DirectActor } from './actor-source.ts';

interface InspectableActor {
  readonly getPersistedSnapshot: () => unknown;
  readonly system: {
    readonly inspect: (
      receive: (event: {
        readonly type: string;
        readonly actorRef: unknown;
        readonly snapshot?: unknown;
      }) => void,
    ) => { readonly unsubscribe: Unsubscribe };
  };
}

const isInspectable = (actor: object): actor is InspectableActor =>
  'getPersistedSnapshot' in actor &&
  typeof actor.getPersistedSnapshot === 'function' &&
  'system' in actor &&
  typeof actor.system === 'object' &&
  actor.system !== null &&
  'inspect' in actor.system &&
  typeof actor.system.inspect === 'function';

/** XState beta.11 passive observers can report already handled child errors.
 * Inspect the exact actor, leaving error ownership to its parent and native subscribers. */
export const subscribeDirectActor = <Snapshot, Event>(
  actor: DirectActor<Snapshot, Event>,
  receive: (snapshot: Snapshot) => void,
): Unsubscribe => {
  const publish = (snapshot: Snapshot): void => {
    try {
      receive(snapshot);
    } catch {
      // A broken projection must not interrupt the producer. Explicit reads still report errors.
    }
  };
  if (isInspectable(actor)) {
    const subscription = actor.system.inspect((event) => {
      if (event.type === '@xstate.transition' && event.actorRef === actor) {
        publish(event.snapshot === undefined ? actor.getSnapshot() : (event.snapshot as Snapshot));
      }
    });
    return () => subscription.unsubscribe();
  }
  const subscription = actor.subscribe(publish);
  return typeof subscription === 'function' ? subscription : () => subscription.unsubscribe();
};
