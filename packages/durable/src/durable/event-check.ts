import type { AnyEventObject, TransitionCheck } from 'xstate';

export const checkExternalEvent = (
  snapshot: unknown,
  event: AnyEventObject,
): TransitionCheck<AnyEventObject> | undefined => {
  if (
    typeof snapshot !== 'object' ||
    snapshot === null ||
    !('check' in snapshot) ||
    typeof snapshot.check !== 'function'
  ) {
    return undefined;
  }
  const check = snapshot.check as (event: AnyEventObject) => TransitionCheck<AnyEventObject>;
  return check.call(snapshot, event);
};
