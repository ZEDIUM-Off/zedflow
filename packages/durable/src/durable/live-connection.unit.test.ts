import { describe, expect, test, vi } from 'vite-plus/test';
import type { AnyActorLogic } from 'xstate';
import { LiveConnection } from './live-connection.ts';
import type { LiveRunSource } from './live-contract.ts';
import { declinedReceipt } from './live-event-queue.ts';

describe('LiveConnection', () => {
  test('disconnect removes only its subscriptions and does not cancel accepted work', () => {
    const unsubscribe = vi.fn();
    const cancel = vi.fn();
    const source: LiveRunSource<AnyActorLogic> = {
      getSnapshot: () => ({ phase: 'running', revision: 0 }),
      subscribe: () => unsubscribe,
      send: (_event, options) => declinedReceipt(options.requestId, 'ended'),
      cancel,
    };
    const connection = new LiveConnection(source);
    const remove = connection.subscribe(() => undefined);
    remove();
    connection.subscribe(() => undefined);
    connection.disconnect();
    connection.disconnect();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(cancel).not.toHaveBeenCalled();
    expect(() => connection.subscribe(() => undefined)).toThrow(/disconnected/);
    expect(() => connection.cancel()).toThrow(/disconnected/);
    expect(connection.getSnapshot().revision).toBe(0);
  });
});

test('disconnect during immediate subscription delivery removes the newly registered listener', () => {
  const unsubscribe = vi.fn();
  const source: LiveRunSource<AnyActorLogic> = {
    getSnapshot: () => ({ phase: 'opening', revision: 0 }),
    subscribe: (listener) => {
      listener({ phase: 'opening', revision: 0 });
      return unsubscribe;
    },
    send: (_event, options) => declinedReceipt(options.requestId, 'ended'),
    cancel: () => undefined,
  };
  const connection = new LiveConnection(source);
  connection.subscribe(() => connection.disconnect());
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
