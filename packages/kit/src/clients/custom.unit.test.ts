import { type DirectActor } from '@zf/client';
import { expect, expectTypeOf, test } from 'vite-plus/test';
import { z } from 'zod';
import { defineActorClient } from '../index.ts';

const event = z.object({ type: z.literal('SET'), count: z.number().int() }).strict();
const native = z.object({ count: z.number(), private: z.string() });

test('custom actors use typed projections and schema-validated events without lifecycle ownership', () => {
  const snapshot = { count: 0, private: 'secret' };
  const observers = new Set<(value: typeof snapshot) => void>();
  const actor: DirectActor<typeof snapshot, z.output<typeof event>> = {
    getSnapshot: () => snapshot,
    subscribe: (receive) => {
      observers.add(receive);
      return () => {
        observers.delete(receive);
      };
    },
    send: (event) => {
      snapshot.count = event.count;
      for (const receive of observers) {
        receive(snapshot);
      }
    },
  };
  const definition = defineActorClient({
    id: 'custom',
    version: 1,
    snapshot: native,
    events: { SET: event },
    state: () => 'ready' as const,
    status: () => 'active',
    project: ({ count }) => ({ count }),
  });
  const client = definition.connect(actor);
  expectTypeOf(client.data.get()).toEqualTypeOf<{ readonly count: number }>();
  expectTypeOf<Parameters<typeof client.send>[0]>().toEqualTypeOf<{ type: 'SET'; count: number }>();
  const changes: number[] = [];
  const release = client.data.subscribe(({ count }) => changes.push(count));
  const initialVersion = client.snapshot.get().version;
  void client.send({ type: 'SET', count: 2 });
  expect(changes).toEqual([0, 2]);
  expect(client.snapshot.get().version).toBeGreaterThan(initialVersion);
  expect(client.data.get()).toEqual({ count: 2 });
  expect(client.check({ type: 'SET', count: 3 })).toEqual({ status: 'unknown' });
  release();
  expect(observers.size).toBe(0);
});

test('captures declarations and refuses cyclic projections or invalid event schemas', () => {
  const events = { SET: event };
  const cyclic: { self?: unknown } = {};
  cyclic.self = cyclic;
  const definition = defineActorClient({
    id: 'custom',
    version: 1,
    snapshot: native,
    events,
    state: () => 'ready',
    status: () => 'active',
    project: () => ({ cyclic }),
  });
  expect(() => definition.project({ count: 0, private: 'secret' })).toThrow(/Circular/);
  Object.assign(events, { RESET: z.object({ type: z.literal('RESET') }) });
  expect(() => definition.parseEvent({ type: 'RESET' })).toThrow(/Undeclared/);
  expect(Object.isFrozen(definition.contract.events)).toBe(true);
  expect(() => definition.parseEvent({ type: 'SET', count: 2, secret: 'private' })).toThrow();
});
