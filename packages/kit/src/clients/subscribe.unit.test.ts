import { expect, test, vi } from 'vite-plus/test';
import { createActor } from 'xstate';
import { createModelCallActor } from '../actors/model-call.ts';
import { createModelCallClient } from './native.ts';
import { subscribeDirectActor } from '@zf/client';

const input = {
  modelRef: 'fake/chat',
  request: { systemPrompt: '', messages: [], tools: [], provenance: [] },
};

test('inspection filters actor identity, releases cleanly and isolates listener failures', () => {
  vi.useFakeTimers();
  let inspect:
    | ((event: { type: string; actorRef: unknown; snapshot: unknown }) => void)
    | undefined;
  const unsubscribe = vi.fn();
  const actor = {
    getSnapshot: () => 'snapshot',
    getPersistedSnapshot: () => ({}),
    send: () => {},
    subscribe: vi.fn(),
    system: {
      inspect: (receive: NonNullable<typeof inspect>) => {
        inspect = receive;
        return { unsubscribe };
      },
    },
  };
  const receive = vi.fn(() => {
    throw new Error('projection failure');
  });
  try {
    const release = subscribeDirectActor(actor, receive);
    inspect?.({ type: '@xstate.transition', actorRef: {}, snapshot: 'child' });
    inspect?.({ type: '@xstate.actor', actorRef: actor, snapshot: 'initial' });
    expect(receive).not.toHaveBeenCalled();
    expect(() =>
      inspect?.({ type: '@xstate.transition', actorRef: actor, snapshot: 'next' }),
    ).not.toThrow();
    expect(receive).toHaveBeenCalledExactlyOnceWith('next');
    expect(actor.subscribe).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    inspect?.({ type: '@xstate.transition', actorRef: actor, snapshot: undefined });
    expect(receive).toHaveBeenLastCalledWith('snapshot');
    release();
    expect(unsubscribe).toHaveBeenCalledOnce();
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});

test('observing a root does not suppress its otherwise unhandled error', async () => {
  vi.useFakeTimers();
  const failure = new Error('unhandled root');
  const actor = createActor(
    createModelCallActor({
      call: async () => {
        throw failure;
      },
    }),
    { input },
  );
  const release = createModelCallClient(actor).status.subscribe(() => {});
  try {
    actor.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(actor.getSnapshot().status).toBe('error');
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    expect(() => vi.runAllTimers()).toThrow(failure);
  } finally {
    release();
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});
