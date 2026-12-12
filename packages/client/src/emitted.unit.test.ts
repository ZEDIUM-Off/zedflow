import { describe, expect, expectTypeOf, it } from 'vite-plus/test';
import { TranscriptActor, type TranscriptEmission } from '../tests/support/transcript.ts';
import { createEmittedEvents } from './emitted.ts';

describe('createEmittedEvents', () => {
  it('shares one source, filters typed events, and treats reused callbacks independently', () => {
    const actor = new TranscriptActor();
    const events = createEmittedEvents(actor.onEmission);
    expect(actor.eventReaders).toBe(0);
    const counts: number[] = [];
    const receive = (event: { readonly type: 'closed'; readonly count: number }) =>
      counts.push(event.count);
    const stopA = events.on('closed', receive);
    const stopB = events.on('closed', receive);
    const stopEntry = events.on('entry', (event) => {
      expectTypeOf(event.type).toEqualTypeOf<'entry'>();
      expect(event.entry.text).toBe('hello');
    });
    expect(actor.eventReaders).toBe(1);
    actor.send({ type: 'append', text: 'hello', category: 'note' });
    stopA();
    stopA();
    actor.send({ type: 'close' });
    expect(counts).toEqual([1]);
    stopB();
    stopEntry();
    expect(actor.eventReaders).toBe(0);
  });

  it('removes failed subscriptions before a later successful connection', () => {
    const actor = new TranscriptActor();
    let online = false;
    const events = createEmittedEvents<TranscriptEmission>((receive) => {
      if (!online) {
        throw new Error('offline');
      }
      return actor.onEmission(receive);
    });
    const failed: string[] = [];
    expect(() => events.subscribe((event) => failed.push(event.type))).toThrow('offline');
    online = true;
    const seen: string[] = [];
    const stop = events.subscribe((event) => seen.push(event.type));
    actor.send({ type: 'close' });
    expect(failed).toEqual([]);
    expect(seen).toEqual(['closed']);
    stop();
    expect(actor.eventReaders).toBe(0);
  });

  it('continues delivering to independent streams when a callback throws', async () => {
    const actor = new TranscriptActor();
    const events = createEmittedEvents(actor.onEmission);
    const stop = events.subscribe(() => {
      throw new Error('callback');
    });
    const stream = events.stream();
    const waiting = stream.next();
    expect(() => actor.send({ type: 'close' })).toThrow(AggregateError);
    expect(await waiting).toMatchObject({ value: { value: { type: 'closed', count: 0 } } });
    await stream.return?.();
    stop();
    expect(actor.eventReaders).toBe(0);
  });
});
