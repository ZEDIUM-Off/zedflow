import { describe, expect, test } from 'vite-plus/test';
import { createAsyncLogic, createMachine } from 'xstate';
import { createDurable } from 'xstate/durable';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import { RunIndex } from '../trace/run-index.ts';
import { HostDurableAdapter } from './adapter.ts';
import { DurableRunContext } from './run-context.ts';
import { DurableRunStore, toRunIdentity } from './run-store.ts';

describe('DurableRunContext', () => {
  test('initializes, applies events, restores checkpoints, and flushes trace sink', async () => {
    const machine = createMachine({
      id: 'ctxMachine',
      initial: 'idle',
      context: { steps: 0 },
      states: {
        idle: {
          on: {
            STEP: ({ context }) => ({ target: 'idle', context: { steps: context.steps + 1 } }),
            DONE: { target: 'done' },
          },
        },
        done: { type: 'final' },
      },
    });
    const store = new DurableRunStore({
      backend: new MemoryCheckpointBackend(),
      index: new RunIndex(),
    });
    const traceSink = new JsonlTraceSink({ runId: 'ctx-1' });
    const adapter = new HostDurableAdapter<typeof machine>({ runId: 'ctx-1', liveTimers: false });
    const durable = createDurable(machine, adapter, { inspect: traceSink.inspect });
    const context = new DurableRunContext({
      identity: toRunIdentity('ctx-1', durable),
      durable,
      adapter,
      traceSink,
      store,
      waitForTimers: false,
    });

    const initial = await context.initialize(undefined);
    const stepped = await context.applyEvent(initial.snapshot, { type: 'STEP' });
    expect(stepped.snapshot.context.steps).toBe(1);
    expect(context.shouldContinue(stepped.checkpoint)).toBe(false);
    await context.dispose();

    const adapter2 = new HostDurableAdapter<typeof machine>({ runId: 'ctx-1', liveTimers: false });
    const durable2 = createDurable(machine, adapter2);
    const context2 = new DurableRunContext({
      identity: toRunIdentity('ctx-1', durable2),
      durable: durable2,
      adapter: adapter2,
      traceSink: new JsonlTraceSink({ runId: 'ctx-1' }),
      store,
      waitForTimers: false,
    });
    const restored = await context2.restore();
    expect(restored.snapshot.context.steps).toBe(1);
    expect((await traceSink.readAll()).length).toBeGreaterThan(0);
  });

  test('stops live async children and marks status stopped on abort', async () => {
    let aborted = false;
    const hanging = createAsyncLogic<string>({
      run: ({ signal }) =>
        new Promise<string>(() => {
          signal.addEventListener('abort', () => {
            aborted = true;
          });
        }),
    });
    const machine = createMachine({
      id: 'abortable',
      initial: 'working',
      states: {
        working: { invoke: { src: hanging, onDone: { target: 'done' } } },
        done: { type: 'final' },
      },
    });
    const store = new DurableRunStore({
      backend: new MemoryCheckpointBackend(),
      index: new RunIndex(),
    });
    const controller = new AbortController();
    const adapter = new HostDurableAdapter<typeof machine>({
      runId: 'abort-1',
      liveTimers: false,
      signal: controller.signal,
    });
    const durable = createDurable(machine, adapter);
    const context = new DurableRunContext({
      identity: toRunIdentity('abort-1', durable),
      durable,
      adapter,
      traceSink: new JsonlTraceSink({ runId: 'abort-1' }),
      store,
      waitForTimers: false,
    });

    const initial = await context.initialize(undefined);
    expect(context.shouldContinue(initial.checkpoint)).toBe(true);
    controller.abort();
    expect(await context.awaitNextEvent()).toBeUndefined();
    await context.markAborted(initial.snapshot);
    await context.dispose();

    expect(aborted).toBe(true);
    expect((await store.index.get('abort-1'))?.status).toBe('stopped');
  });

  test('persists checkpoint BEFORE executing effects (Effect Sandwich)', async () => {
    const backend = new MemoryCheckpointBackend();
    let checkpointVisibleDuringEffect = false;
    const checkEffect = createAsyncLogic<string>({
      run: async () => {
        const stored = await backend.load('sandwich-1');
        checkpointVisibleDuringEffect = stored !== undefined;
        return 'ok';
      },
    });
    const machine = createMachine({
      id: 'sandwichMachine',
      initial: 'working',
      states: {
        working: { invoke: { src: checkEffect, onDone: { target: 'done' } } },
        done: { type: 'final' },
      },
    });
    const store = new DurableRunStore({ backend, index: new RunIndex() });
    const adapter = new HostDurableAdapter<typeof machine>({
      runId: 'sandwich-1',
      liveTimers: false,
    });
    const durable = createDurable(machine, adapter);
    const context = new DurableRunContext({
      identity: toRunIdentity('sandwich-1', durable),
      durable,
      adapter,
      traceSink: new JsonlTraceSink({ runId: 'sandwich-1' }),
      store,
      waitForTimers: false,
    });

    await context.initialize(undefined);
    const doneEvent = await context.awaitNextEvent();
    expect(doneEvent).toBeDefined();
    expect(checkpointVisibleDuringEffect).toBe(true);
    await context.dispose();
  });

  test('supports attaching and detaching dynamic inspect observers via context.inspect()', async () => {
    const machine = createMachine({
      id: 'inspectable',
      initial: 'a',
      states: { a: { on: { NEXT: { target: 'b' } } }, b: { type: 'final' } },
    });
    const store = new DurableRunStore({
      backend: new MemoryCheckpointBackend(),
      index: new RunIndex(),
    });
    const adapter = new HostDurableAdapter<typeof machine>({ runId: 'insp-1', liveTimers: false });
    const durable = createDurable(machine, adapter);
    const context = new DurableRunContext({
      identity: toRunIdentity('insp-1', durable),
      durable,
      adapter,
      traceSink: new JsonlTraceSink({ runId: 'insp-1' }),
      store,
      waitForTimers: false,
    });

    const initial = await context.initialize(undefined);
    const seen: string[] = [];
    const sub = context.inspect((event) => {
      seen.push(event.type);
    });
    await context.applyEvent(initial.snapshot, { type: 'NEXT' });
    sub.unsubscribe();
    expect(seen.length).toBeGreaterThan(0);
    await context.dispose();
  });
});
