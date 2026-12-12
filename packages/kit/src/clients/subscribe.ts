import type { Unsubscribe } from '@zf/client';
import type { ClientActor } from './types.ts';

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

/** beta.11 passive observers still report handled child errors. Inspection never owns errors. */
export const subscribeClientActor = <Event>(
  actor: ClientActor<Event>,
  receive: (snapshot: unknown) => void,
): Unsubscribe => {
  if (isInspectable(actor)) {
    const subscription = actor.system.inspect((event) => {
      if (event.type === '@xstate.transition' && event.actorRef === actor) {
        try {
          receive(event.snapshot);
        } catch (error) {
          // Projection/listener failures must not become actor execution failures.
          setTimeout(() => {
            throw error;
          });
        }
      }
    });
    return () => subscription.unsubscribe();
  }
  const subscription = actor.subscribe(receive);
  return typeof subscription === 'function' ? subscription : () => subscription.unsubscribe();
};
