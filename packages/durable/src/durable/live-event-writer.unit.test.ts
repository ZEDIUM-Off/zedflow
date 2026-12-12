import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { LiveEventWriter } from './live-event-writer.ts';
import { RunnerSession } from './runner-session.ts';

const machine = createMachine({
  id: 'checkedLive',
  initial: 'open',
  context: { count: 0 },
  states: {
    open: {
      on: {
        ADD: ({ context }) => ({ context: { count: context.count + 1 } }),
        DENY: ({ reject }) => reject([{ type: 'denied' }]),
      },
    },
  },
});

describe('LiveEventWriter', () => {
  test('checks rejection before admission, checkpoints accepted events and reports admission-only duplicates honestly', async () => {
    const backend = new MemoryCheckpointBackend();
    const session = new RunnerSession({ backend, liveEventCapacity: 1 }, async () => undefined);
    const writer = new LiveEventWriter(session.store, Date.now);
    await session.run('live-write', { logic: machine }, async (context) => {
      let current = await context.initialize(undefined);
      for (const [type, id, status] of [
        ['DENY', 'denied', 'rejected'],
        ['ADD', 'add', 'applied'],
        ['ADD', 'add', 'duplicate'],
      ]) {
        const receipt = context.live.send({ type: type ?? 'ADD' }, { requestId: id ?? '' });
        const token = await context.awaitNextEvent();
        const request = token === undefined ? undefined : context.live.events.take(token);
        if (request === undefined) {
          throw new Error('Missing live request');
        }
        current = await writer.apply(context, current, request);
        expect(await receipt.completion).toMatchObject({ status, persisted: status === 'applied' });
        // Forget the recent receipt to exercise durable admission deduplication next.
        if (status === 'applied') {
          const other = context.live.send({ type: 'UNKNOWN' }, { requestId: 'other' });
          const otherToken = await context.awaitNextEvent();
          const otherRequest =
            otherToken === undefined ? undefined : context.live.events.take(otherToken);
          if (otherRequest !== undefined) {
            current = await writer.apply(context, current, otherRequest);
          }
          await other.completion;
        }
      }
      expect(current.snapshot.context.count).toBe(1);
      expect(await backend.loadRequest('send:live-write:denied')).toBeUndefined();
      expect(await backend.loadRequest('send:live-write:add')).toBeDefined();
      return { runId: 'live-write', ...current, status: 'waiting' };
    });
  });
});

test('does not admit or apply a taken request when already aborted', async () => {
  const backend = new MemoryCheckpointBackend();
  const session = new RunnerSession({ backend }, async () => undefined);
  const writer = new LiveEventWriter(session.store, Date.now);
  let completion: Promise<unknown> | undefined;
  await session.run('aborted-write', { logic: machine }, async (context) => {
    const current = await context.initialize(undefined);
    const receipt = context.live.send({ type: 'ADD' }, { requestId: 'not-admitted' });
    completion = receipt.completion;
    const token = await context.awaitNextEvent();
    const request = token === undefined ? undefined : context.live.events.take(token);
    if (request === undefined) {
      throw new Error('Missing live request');
    }
    context.live.cancel();
    expect(await writer.apply(context, current, request)).toBe(current);
    expect(await backend.loadRequest('send:aborted-write:not-admitted')).toBeUndefined();
    expect((await backend.load('aborted-write'))?.checkpoint.snapshot).toMatchObject({
      context: { count: 0 },
    });
    return { runId: 'aborted-write', ...current, status: 'stopped' };
  });
  expect(await completion).toEqual({ status: 'cancelled', persisted: false });
});
