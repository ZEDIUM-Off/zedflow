import { fromStore, type EnqueueObject } from '@xstate/store';
import { describe, expect, expectTypeOf, test } from 'vite-plus/test';
import { createActor, setup, types, type EventFromLogic, type InputFrom } from 'xstate';
import { restoreActor } from 'xstate/persist';
import { defineStore } from './store.ts';

interface CounterState {
  readonly count: number;
  readonly labels: readonly string[];
}
const defaultSeed: CounterState = Object.freeze({ count: 10, labels: Object.freeze(['seed']) });
const createCounter = (seed: CounterState = defaultSeed) =>
  defineStore({
    context: (input: Partial<CounterState> = {}): CounterState => ({
      ...structuredClone(seed),
      ...input,
    }),
    on: {
      add: (context: CounterState, event: { by: number }) => ({
        ...context,
        count: context.count + event.by,
      }),
      label: (context: CounterState, event: { value: string }) => ({
        ...context,
        labels: [...context.labels, event.value],
      }),
    },
  });
const counter = createCounter();
const selectCount = (snapshot: { readonly context: CounterState }) => snapshot.context.count;
const createOwner = () =>
  setup({
    actors: { counter },
    schemas: { input: types<Partial<CounterState>>() },
  }).createMachine({
    context: ({ input }) => input,
    initial: 'open',
    states: {
      open: { invoke: { id: 'counter', src: 'counter', input: ({ context }) => context } },
    },
  });

describe('defineStore native actor logic', () => {
  test('preserves the published fromStore API rather than introducing a DSL', () => {
    expect(defineStore).toBe(fromStore);
    expectTypeOf<EventFromLogic<typeof counter>>().toExtend<
      { type: 'add'; by: number } | { type: 'label'; value: string }
    >();
    expectTypeOf<InputFrom<typeof counter>>().toEqualTypeOf<Partial<CounterState> | undefined>();
    expectTypeOf<{ type: 'add'; by: number }>().toExtend<EventFromLogic<typeof counter>>();
    expectTypeOf<{ type: 'add'; by: string }>().not.toExtend<EventFromLogic<typeof counter>>();
    expectTypeOf<{ count: string }>().not.toExtend<InputFrom<typeof counter>>();
    expectTypeOf<{ type: 'missing' }>().not.toExtend<EventFromLogic<typeof counter>>();
    expectTypeOf(selectCount).returns.toEqualTypeOf<number>();
    expectTypeOf<
      ReturnType<typeof counter.getInitialSnapshot>['context']
    >().toEqualTypeOf<CounterState>();
  });

  test('creates fresh initial context and nested seed values for each actor', () => {
    const first = createActor(counter, { input: {} }).start();
    const second = createActor(counter, { input: {} }).start();
    expect(first.getSnapshot().context).not.toBe(second.getSnapshot().context);
    expect(first.getSnapshot().context.labels).not.toBe(second.getSnapshot().context.labels);
    first.send({ type: 'label', value: 'first' });
    expect(second.getSnapshot().context.labels).toEqual(['seed']);
    expect(defaultSeed.labels).toEqual(['seed']);
    first.stop();
    second.stop();
  });

  test('applies configured defaults once and invocation overrides last', () => {
    const configured = createCounter({ count: 20, labels: ['configured'] });
    const defaults = createActor(configured, { input: {} }).start();
    const overridden = createActor(configured, { input: { count: 3 } }).start();
    expect(defaults.getSnapshot().context).toEqual({ count: 20, labels: ['configured'] });
    expect(overridden.getSnapshot().context).toEqual({ count: 3, labels: ['configured'] });
    defaults.stop();
    overridden.stop();
  });

  test('does not mutate earlier snapshots or readonly configuration', () => {
    const actor = createActor(counter, { input: {} }).start();
    const before = actor.getSnapshot();
    actor.send({ type: 'add', by: 4 });
    expect(before.context.count).toBe(10);
    expect(selectCount(actor.getSnapshot())).toBe(14);
    expect(defaultSeed.count).toBe(10);
    actor.stop();
  });

  test('supports ordinary typed snapshot subscriptions and selectors', () => {
    const actor = createActor(counter, { input: { count: 1 } }).start();
    const observed: number[] = [];
    const subscription = actor.subscribe((snapshot) => observed.push(selectCount(snapshot)));
    actor.send({ type: 'add', by: 2 });
    actor.send({ type: 'add', by: 3 });
    subscription.unsubscribe();
    actor.send({ type: 'add', by: 4 });
    expect(observed).toEqual([3, 6]);
    actor.stop();
  });

  test('invokes one isolated store instance in each owner', () => {
    const owner = createOwner();
    const first = createActor(owner, { input: { count: 1 } }).start();
    const second = createActor(owner, { input: { count: 2 } }).start();
    const firstStore = first.getSnapshot().children.counter;
    const secondStore = second.getSnapshot().children.counter;
    expect(Object.keys(first.getSnapshot().children)).toEqual(['counter']);
    expect(firstStore).not.toBe(secondStore);
    firstStore?.send({ type: 'add', by: 5 });
    expect(firstStore?.getSnapshot().context.count).toBe(6);
    expect(secondStore?.getSnapshot().context.count).toBe(2);
    first.stop();
    second.stop();
  });

  test('restores without calling the seed factory again', () => {
    let initializations = 0;
    const logic = defineStore({
      context: () => ({ count: ++initializations }),
      on: {
        add: (context: Readonly<{ count: number }>, event: { by: number }) => ({
          count: context.count + event.by,
        }),
      },
    });
    const actor = createActor(logic).start();
    actor.send({ type: 'add', by: 5 });
    const persisted = actor.getPersistedSnapshot();
    actor.stop();
    const restored = restoreActor(logic, persisted).start();
    expect(restored.getSnapshot().context.count).toBe(6);
    expect(initializations).toBe(1);
    restored.stop();
  });

  test('preserves native emitted events', () => {
    const logic = defineStore({
      context: { count: 0 },
      schemas: { emitted: { changed: types<{ count: number }>() } },
      on: {
        add: (
          context: Readonly<{ count: number }>,
          event: { by: number },
          enq: EnqueueObject<{ count: number }, { type: 'changed'; count: number }>,
        ) => {
          enq.emit.changed({ count: context.count + event.by });
          return { count: context.count + event.by };
        },
      },
    });
    const actor = createActor(logic).start();
    const emitted: unknown[] = [];
    actor.on('changed', (event) => emitted.push(event));
    actor.send({ type: 'add', by: 3 });
    expect(emitted).toEqual([{ type: 'changed', count: 3 }]);
    actor.stop();
  });
});
