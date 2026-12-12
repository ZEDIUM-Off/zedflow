import { describe, expect, test } from 'vite-plus/test';
import type { AnyEventObject } from 'xstate';
import { LiveEventQueue } from './live-event-queue.ts';

describe('LiveEventQueue', () => {
  test('bounds outstanding work, clones payloads, and deduplicates pending and recent receipts', async () => {
    const tokens: AnyEventObject[] = [];
    const queue = new LiveEventQueue(1, (token) => tokens.push(token));
    const event = { type: 'ADD', value: 1 };
    const receipt = queue.send(event, 'one');
    event.value = 9;
    expect(receipt.accepted).toBe(true);
    expect(receipt.persisted).toBe(false);
    expect(queue.send(event, 'one')).toBe(receipt);
    expect(await queue.send(event, 'two').completion).toEqual({ status: 'full', persisted: false });
    const request = queue.take(tokens[0] ?? { type: 'missing' });
    expect(request?.event).toEqual({ type: 'ADD', value: 1 });
    if (request === undefined) {
      throw new Error('Missing request');
    }
    expect(queue.send(event, 'two').accepted).toBe(false);
    queue.settle(request, { status: 'applied', persisted: true });
    expect(await receipt.completion).toEqual({ status: 'applied', persisted: true });
    expect(queue.send(event, 'one')).toBe(receipt);
    const two = queue.send(event, 'two');
    queue.end('cancelled');
    expect(await two.completion).toEqual({ status: 'cancelled', persisted: false });
    expect(await queue.send(event, 'three').completion).toEqual({
      status: 'cancelled',
      persisted: false,
    });
  });

  test('validates identities and capacity and settles taken requests on failure', async () => {
    expect(() => new LiveEventQueue(0, () => undefined)).toThrow(/positive/);
    const tokens: AnyEventObject[] = [];
    const queue = new LiveEventQueue(1, (token) => tokens.push(token));
    expect(() => queue.send({ type: 'A' }, '')).toThrow(/requestId/);
    const receipt = queue.send({ type: 'A' }, 'a');
    queue.take(tokens[0] ?? { type: 'missing' });
    queue.end('failed');
    expect(await receipt.completion).toEqual({ status: 'failed', persisted: false });
  });
});
