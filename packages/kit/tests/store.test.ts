import { describe, expect, test } from 'vite-plus/test';
import { createActor, setup, types, type SnapshotFrom } from 'xstate';
import { defineStore } from '../src/index.ts';

const reader = setup({
  schemas: {
    context: types<{ selected: number }>(),
    events: {
      ADD: types<{ by: number }>(),
      READ: types(),
      VALUE: types<{ count: number }>(),
    },
  },
}).createMachine({
  id: 'store-reader',
  context: { selected: -1 },
  on: {
    ADD: ({ parent, event }, enq) => {
      enq.sendTo(parent, { type: 'STORE_ADD', by: event.by });
    },
    READ: ({ parent, self }, enq) => {
      enq.sendTo(parent, { type: 'STORE_READ', readerId: self.id });
    },
    VALUE: ({ event }) => ({ context: { selected: event.count } }),
  },
});

const createSharedOwner = (seed: Readonly<{ count: number }>) => {
  const counter = defineStore({
    context: () => ({ ...seed }),
    on: {
      add: (context: typeof seed, event: { by: number }) => ({ count: context.count + event.by }),
    },
  });
  return setup({
    actors: { counter, reader },
    schemas: {
      events: {
        ADD_FROM: types<{ readerId: 'left' | 'right'; by: number }>(),
        READ_FROM: types<{ readerId: 'left' | 'right' }>(),
        STORE_ADD: types<{ by: number }>(),
        STORE_READ: types<{ readerId: string }>(),
      },
    },
  }).createMachine({
    id: 'shared-store-owner',
    invoke: [
      { id: 'counter', src: 'counter' },
      { id: 'left', src: 'reader' },
      { id: 'right', src: 'reader' },
    ],
    on: {
      ADD_FROM: ({ children, event }, enq) => {
        enq.sendTo(children[event.readerId], { type: 'ADD', by: event.by });
      },
      READ_FROM: ({ children, event }, enq) => {
        enq.sendTo(children[event.readerId], { type: 'READ' });
      },
      STORE_ADD: ({ event }, enq) => {
        enq.sendTo('counter', { type: 'add', by: event.by });
      },
      STORE_READ: ({ children, event }, enq) => {
        const snapshot = children['counter']?.getSnapshot() as SnapshotFrom<typeof counter>;
        enq.sendTo(children[event.readerId], { type: 'VALUE', count: snapshot.context.count });
      },
    },
  });
};

describe('public defineStore ownership and sharing', () => {
  test('lets native in-memory descendants share one store through explicit owner events', () => {
    const owner = createActor(createSharedOwner(Object.freeze({ count: 10 }))).start();
    expect(Object.keys(owner.getSnapshot().children).sort()).toEqual(['counter', 'left', 'right']);
    owner.send({ type: 'ADD_FROM', readerId: 'left', by: 2 });
    owner.send({ type: 'READ_FROM', readerId: 'right' });
    expect(owner.getSnapshot().children.right?.getSnapshot().context.selected).toBe(12);
    owner.send({ type: 'ADD_FROM', readerId: 'right', by: 3 });
    owner.send({ type: 'READ_FROM', readerId: 'left' });
    expect(owner.getSnapshot().children.left?.getSnapshot().context.selected).toBe(15);
    expect(owner.getSnapshot().children.counter?.getSnapshot().context.count).toBe(15);
    expect(owner.getSnapshot().children.left?.getSnapshot().children).toEqual({});
    expect(owner.getSnapshot().children.right?.getSnapshot().children).toEqual({});
    owner.stop();
  });

  test('does not turn a shared definition into project-wide mutable state', () => {
    const definition = createSharedOwner(Object.freeze({ count: 1 }));
    const first = createActor(definition).start();
    const second = createActor(definition).start();
    first.send({ type: 'ADD_FROM', readerId: 'left', by: 9 });
    first.send({ type: 'READ_FROM', readerId: 'right' });
    second.send({ type: 'READ_FROM', readerId: 'right' });
    expect(first.getSnapshot().children.right?.getSnapshot().context.selected).toBe(10);
    expect(second.getSnapshot().children.right?.getSnapshot().context.selected).toBe(1);
    first.stop();
    second.stop();
  });

  test('accepts a readonly TypeScript definition without serializing its factory', () => {
    const seed: Readonly<{ count: number }> = Object.freeze({ count: 5 });
    const definition = Object.freeze({
      context: (input: Partial<typeof seed> = {}) => ({ ...seed, ...input }),
      on: Object.freeze({
        add: (context: typeof seed, event: { by: number }) => ({ count: context.count + event.by }),
      }),
    });
    const actor = createActor(defineStore(definition), { input: { count: 2 } }).start();
    actor.send({ type: 'add', by: 3 });
    expect(actor.getSnapshot().context.count).toBe(5);
    expect(JSON.parse(JSON.stringify(actor.getPersistedSnapshot()))).toEqual({
      status: 'active',
      context: { count: 5 },
    });
    expect(seed).toEqual({ count: 5 });
    actor.stop();
  });
});
