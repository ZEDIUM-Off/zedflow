import { defineQuery, type ActorSnapshot } from '@zf/client';
import { describe, expect, expectTypeOf, test } from 'vite-plus/test';
import { createActor, setup, types } from 'xstate';
import { z } from 'zod';
import {
  defineActorClient,
  defineMachineClient,
  defineStore,
  defineStoreClient,
} from '../index.ts';

const native = z.object({
  status: z.enum(['active', 'done', 'error', 'stopped']),
  value: z.string(),
  context: z.object({ count: z.number(), private: z.string() }),
});
const increment = z.object({ type: z.literal('ADD'), by: z.number().int() }).strict();
const definition = defineMachineClient({
  id: 'counter',
  version: 1,
  snapshot: native,
  state: ({ value }: z.output<typeof native>): string => value,
  status: ({ status }) => status,
  project: ({ context }: z.output<typeof native>): { readonly count: number } => ({
    count: context.count,
  }),
  events: { ADD: increment },
  commands: { add: (by: number) => ({ type: 'ADD' as const, by }) },
  queries: {
    values: defineQuery({
      maxLimit: 2,
      read: (snapshot: ActorSnapshot<string, { readonly count: number }>) => ({
        items: [snapshot.data.count],
      }),
    }),
  },
});
const logic = setup({
  schemas: {
    context: types<{ count: number; private: string }>(),
    events: { ADD: types<{ by: number }>() },
  },
}).createMachine({
  id: 'counter',
  context: { count: 0, private: 'secret' },
  initial: 'ready',
  states: {
    ready: {
      on: { ADD: ({ context, event }) => ({ context: { count: context.count + event.by } }) },
    },
  },
});

describe('defineActorClient / defineMachineClient', () => {
  test('preserves inferred events, projections, commands and queries on real XState actors', () => {
    const actor = createActor(logic).start();
    const client = definition.connect(actor);
    expectTypeOf(client.data.get()).toEqualTypeOf<{ readonly count: number }>();
    expectTypeOf(client.commands.add(2)).toEqualTypeOf<{ type: 'ADD'; by: number }>();
    expectTypeOf(client.queries.values.get({ limit: 1 }).items).toEqualTypeOf<readonly number[]>();
    const values: number[] = [];
    const release = client.data.subscribe((data) => values.push(data.count));
    expect(client.check(client.commands.add(2))).toEqual({ status: 'accepted' });
    void client.send(client.commands.add(2));
    expect(client.data.get()).toEqual({ count: 2 });
    expect(client.snapshot.get().version).toBeGreaterThan(0);
    expect(values).toEqual([0, 2]);
    expect(definition.project(actor.getPersistedSnapshot())).toEqual(client.data.get());
    expect(client.queries.values.get({ limit: 1 }).items).toEqual([2]);
    expect(
      definition.query?.(actor.getSnapshot(), {
        projectId: 'p',
        runId: 'r',
        name: 'values',
        limit: 1,
      }).items,
    ).toEqual([2]);
    release();
    expect(actor.getSnapshot().status).toBe('active');
    actor.stop();
  });

  test('validates explicit events, whole-event metadata, queries and unknown snapshots', () => {
    const client = definition.connect(createActor(logic).start());
    expect(() => definition.parseEvent({ type: 'ADD', by: 'bad' })).toThrow();
    expect(() => definition.parseEvent({ type: 'ADD', by: 2, private: true })).toThrow();
    expect(() => definition.parseEvent({ type: 'toString' })).toThrow(/Undeclared/);
    expect(() => definition.project({ context: {} })).toThrow();
    expect(() => client.send({ type: 'ADD', by: NaN })).toThrow();
    expect(() => client.queries.values.get({ limit: 3 })).toThrow();
    expect(definition.contract.events['ADD']).toMatchObject({
      properties: { type: { const: 'ADD' }, by: { type: 'integer' } },
      required: ['type', 'by'],
      additionalProperties: false,
    });
  });

  test('detaches and freezes projections, rejecting handles and cycles instead of exposing them', () => {
    const actor = createActor(logic).start();
    const data = definition.connect(actor).data.get();
    expect(Object.isFrozen(data)).toBe(true);
    expect(() => Object.assign(data, { count: 9 })).toThrow();
    expect(actor.getSnapshot().context.count).toBe(0);
    const invalid = defineActorClient({
      id: 'unsafe',
      version: 1,
      snapshot: z.unknown(),
      state: () => 'ready' as const,
      status: () => 'active',
      project: () => ({ actor }),
      events: {},
    });
    expect(() => invalid.project(actor.getSnapshot())).toThrow(/Non-/);
    actor.stop();
  });

  test('uses the same primitives for non-machine stores with strictly selected context and events', () => {
    const store = defineStore({
      context: { count: 0, private: 'hidden' },
      on: {
        ADD: (context: { count: number; private: string }, event: { by: number }) => ({
          ...context,
          count: context.count + event.by,
        }),
      },
    });
    const profile = defineStoreClient({
      id: 'store-counter',
      version: 1,
      snapshot: z.object({ status: z.literal('active'), context: z.object({ count: z.number() }) }),
      state: () => 'ready' as const,
      status: ({ status }) => status,
      project: ({ context }): { readonly count: number } => ({ count: context.count }),
      events: { ADD: increment },
    });
    const actor = createActor(store).start();
    const client = profile.connect(actor);
    expect(client.data.get()).toEqual({ count: 0 });
    void client.send({ type: 'ADD', by: 3 });
    expect(client.data.get()).toEqual({ count: 3 });
    expect(profile.project(actor.getPersistedSnapshot())).toEqual({ count: 3 });
    actor.stop();
  });
});

test('event metadata describes accepted input and rejects mismatched event keys', () => {
  const input = {
    id: 'input-contract',
    version: 1,
    snapshot: native,
    state: () => 'ready',
    status: () => 'active' as const,
    project: () => ({}),
  };
  expect(() => defineActorClient({ ...input, events: { add: increment } })).toThrow(
    /equal its key/,
  );
  const defaults = defineActorClient({
    ...input,
    events: {
      ADD: z.object({ type: z.literal('ADD'), by: z.number().default(1) }),
    },
  });
  expect(defaults.parseEvent({ type: 'ADD', extra: true })).toEqual({ type: 'ADD', by: 1 });
  expect(defaults.contract.events['ADD']).toMatchObject({ required: ['type'] });
  expect(defaults.contract.events['ADD']).not.toHaveProperty('additionalProperties', false);
});

test('hosted queries reject unsupported args and invalid cursors rather than silently dropping them', () => {
  const actor = createActor(logic).start();
  const query = { projectId: 'p', runId: 'r', name: 'values', limit: 1 };
  expect(definition.query?.(actor.getSnapshot(), { ...query, args: {} }).items).toEqual([0]);
  expect(() =>
    definition.query?.(actor.getSnapshot(), { ...query, args: { filter: 'ignored' } }),
  ).toThrow();
  expect(() =>
    definition.query?.(actor.getSnapshot(), { ...query, cursor: 42 as unknown as string }),
  ).toThrow();
  actor.stop();
});
