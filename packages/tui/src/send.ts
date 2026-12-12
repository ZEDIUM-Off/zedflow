import type { PublicEvent } from '@zf/client';
import type { TuiContext } from './context.ts';
import { jsonText } from './safe-text.ts';

export const parseEvent = (text: string): PublicEvent => {
  const value: unknown = JSON.parse(text);
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    !('type' in value) ||
    typeof value.type !== 'string' ||
    value.type.length === 0
  ) {
    throw new Error('Enter a JSON object with a nonempty string type');
  }
  return value as PublicEvent;
};

const assertSend = (context: TuiContext, event: PublicEvent): void => {
  const view = context.view();
  if (
    context.closed() ||
    !context.client.send ||
    !view.interactive ||
    !view.contract ||
    !view.events.includes(event.type) ||
    !Object.hasOwn(view.contract.events, event.type)
  ) {
    throw new Error(`Event not advertised or run is read only: ${event.type}`);
  }
};

const checkEvent = async (context: TuiContext, event: PublicEvent): Promise<void> => {
  const checked = await context.client.check?.({ ...context.target, event });
  if (checked && checked.status !== 'accepted' && checked.status !== 'unknown') {
    throw new Error(`Event check: ${jsonText(checked)}`);
  }
};

/** One tail per attachment context orders picker and editor sends, including their checks. */
const queues = new WeakMap<TuiContext, Promise<void>>();

export const sendEvent = (context: TuiContext, event: PublicEvent): Promise<void> => {
  const pending = (queues.get(context) ?? Promise.resolve()).then(() => dispatch(context, event));
  queues.set(
    context,
    pending.catch(() => {}),
  );
  return pending;
};

const dispatch = async (context: TuiContext, event: PublicEvent): Promise<void> => {
  assertSend(context, event);
  await checkEvent(context, event);
  assertSend(context, event);
  if (['PROMPT', 'CANCEL', 'RESET'].includes(event.type)) {
    context.screen.blocks(context.extensions.reset());
  }
  const result = await context.client.send?.({
    ...context.target,
    event,
    requestId: globalThis.crypto.randomUUID(),
  });
  if (!context.closed()) {
    context.screen.blocks([{ text: `Sent ${event.type}: ${jsonText(result)}` }]);
    context.screen.message(`Send: ${result?.status ?? 'unavailable'}`);
  }
};
