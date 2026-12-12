import { describe, expect, test, vi } from 'vite-plus/test';
import { createAsyncLogic, createMachine, setup, types, type AnyActorLogic } from 'xstate';
import {
  DurableRunner,
  MemoryCheckpointBackend,
  type LiveRunConnection,
  type LiveRunSnapshot,
} from '../../src/index.ts';

const deferred = () => {
  const box: { resolve: () => void } = { resolve: () => undefined };
  const promise = new Promise<void>((resolve) => {
    box.resolve = resolve;
  });
  return { ...box, promise };
};

const heldMachine = () => {
  const entered = deferred();
  const release = deferred();
  const work = createAsyncLogic({
    run: async () => {
      entered.resolve();
      await release.promise;
      return 'finished';
    },
  });
  const machine = setup({
    actors: { work },
    schemas: {
      context: types<{ values: number[] }>(),
      rejections: { notAllowed: types<{ message?: string }>() },
      events: {
        ADD: types<{ value?: number }>(),
        DENY: types<Record<string, never>>(),
        CLOSE: types<Record<string, never>>(),
      },
    },
  }).createMachine({
    id: 'heldLive',
    context: { values: [] as number[] },
    initial: 'working',
    states: {
      working: {
        invoke: { src: 'work', onDone: { target: 'done' } },
        on: {
          ADD: ({ context, event }) => ({
            context: { values: [...context.values, Number(event.value)] },
          }),
          DENY: ({ reject }) => reject([{ type: 'notAllowed' }]),
          CLOSE: { target: 'done' },
        },
      },
      done: { type: 'final' },
    },
  });
  return { machine, entered, release };
};

const ready = async <TLogic extends AnyActorLogic>(connection: LiveRunConnection<TLogic>) => {
  await new Promise<void>((resolve) => {
    connection.subscribe((view) => {
      if (view.snapshot !== undefined) {
        resolve();
      }
    });
  });
};

const requireConnection = <TLogic extends AnyActorLogic>(
  runner: DurableRunner,
  runId: string,
  logic: TLogic,
): LiveRunConnection<TLogic> => {
  const connection = runner.attach(runId, logic);
  if (connection === undefined) {
    throw new Error('Missing active owner');
  }
  return connection;
};

describe('live runtime', () => {
  test('sends during a held async effect with two consistent listeners and no second run lock', async () => {
    const held = heldMachine();
    const backend = new MemoryCheckpointBackend();
    const acquire = vi.spyOn(backend, 'acquireRunLock');
    const runner = new DurableRunner({ backend });
    const running = runner.start({ runId: 'live', logic: held.machine });
    await held.entered.promise;
    const one = requireConnection(runner, 'live', held.machine);
    const two = requireConnection(runner, 'live', held.machine);
    await ready(one);
    const first: LiveRunSnapshot<typeof held.machine>[] = [];
    const second: LiveRunSnapshot<typeof held.machine>[] = [];
    one.subscribe((view) => first.push(view));
    two.subscribe((view) => second.push(view));
    const receipt = one.send({ type: 'ADD', value: 1 }, { requestId: 'one' });
    expect(receipt).toMatchObject({ accepted: true, persisted: false });
    expect(await receipt.completion).toMatchObject({ status: 'applied', persisted: true });
    expect(two.getSnapshot().snapshot?.context.values).toEqual([1]);
    expect(first).toEqual(second);
    expect(first.at(-1)).toBe(second.at(-1));
    expect(acquire).toHaveBeenCalledTimes(1);
    expect((await backend.load('live'))?.checkpoint).toEqual(two.getSnapshot().checkpoint);
    held.release.resolve();
    expect((await running).status).toBe('done');
    expect(two.getSnapshot().phase).toBe('done');
    expect(runner.attach('live', held.machine)).toBeUndefined();
  });

  test('orders events, deduplicates identity across listeners and preserves accepted sends after disconnect', async () => {
    const held = heldMachine();
    const runner = new DurableRunner({ backend: new MemoryCheckpointBackend() });
    const running = runner.start({ runId: 'ordered', logic: held.machine });
    await held.entered.promise;
    const one = requireConnection(runner, 'ordered', held.machine);
    const two = requireConnection(runner, 'ordered', held.machine);
    await ready(one);
    const listener = vi.fn();
    one.subscribe(listener);
    const first = one.send({ type: 'ADD', value: 1 }, { requestId: 'one' });
    expect(two.send({ type: 'ADD', value: 99 }, { requestId: 'one' })).toBe(first);
    const second = two.send({ type: 'ADD', value: 2 }, { requestId: 'two' });
    const third = one.send({ type: 'ADD', value: 3 }, { requestId: 'three' });
    one.disconnect();
    await Promise.all([first.completion, second.completion, third.completion]);
    expect(two.getSnapshot().snapshot?.context.values).toEqual([1, 2, 3]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(() => one.send({ type: 'ADD' }, { requestId: 'no' })).toThrow(/disconnected/);
    held.release.resolve();
    await running;
  });

  test('checks rejection without admitting it and applies partial parallel transitions', async () => {
    const gate = deferred();
    const entered = deferred();
    const work = createAsyncLogic({
      run: async () => {
        entered.resolve();
        await gate.promise;
      },
    });
    const machine = createMachine({
      id: 'partialLive',
      type: 'parallel',
      context: { count: 0 },
      invoke: { src: work },
      states: {
        blocked: { on: { STEP: ({ reject }) => reject([{ type: 'blocked' }]) } },
        allowed: { on: { STEP: ({ context }) => ({ context: { count: context.count + 1 } }) } },
      },
      on: { DENY: ({ reject }) => reject([{ type: 'denied' }]) },
    });
    const backend = new MemoryCheckpointBackend();
    const runner = new DurableRunner({ backend });
    const running = runner.start({ runId: 'partial', logic: machine });
    await entered.promise;
    const connection = requireConnection(runner, 'partial', machine);
    await ready(connection);
    const rejected = await connection.send({ type: 'DENY' }, { requestId: 'deny' }).completion;
    expect(rejected).toMatchObject({
      status: 'rejected',
      persisted: false,
      checkResult: { status: 'rejected' },
    });
    expect(await backend.loadRequest('send:partial:deny')).toBeUndefined();
    const partial = await connection.send({ type: 'STEP' }, { requestId: 'step' }).completion;
    expect(partial).toMatchObject({
      status: 'applied',
      persisted: true,
      checkResult: { status: 'partial' },
    });
    expect(connection.getSnapshot().snapshot?.context.count).toBe(1);
    connection.cancel();
    gate.resolve();
    expect((await running).status).toBe('stopped');
  });

  test('settles queued requests explicitly when completion wins and rejects new work after end', async () => {
    const held = heldMachine();
    const runner = new DurableRunner({ backend: new MemoryCheckpointBackend() });
    const running = runner.start({ runId: 'race', logic: held.machine });
    await held.entered.promise;
    const connection = requireConnection(runner, 'race', held.machine);
    await ready(connection);
    connection.subscribe((view) => {
      if (view.snapshot?.status === 'done') {
        connection.cancel();
      }
    });
    const close = connection.send({ type: 'CLOSE' }, { requestId: 'close' });
    const late = connection.send({ type: 'ADD', value: 9 }, { requestId: 'late' });
    expect(await close.completion).toMatchObject({ status: 'applied', persisted: true });
    expect(await late.completion).toEqual({ status: 'ended', persisted: false });
    expect((await running).status).toBe('done');
    expect(await connection.send({ type: 'ADD' }, { requestId: 'after' }).completion).toEqual({
      status: 'ended',
      persisted: false,
    });
    held.release.resolve();
  });

  test('cancels the owner and pending requests without holding a process for parked runs', async () => {
    const held = heldMachine();
    const backend = new MemoryCheckpointBackend();
    const runner = new DurableRunner({ backend });
    const running = runner.start({ runId: 'cancel', logic: held.machine });
    await held.entered.promise;
    const connection = requireConnection(runner, 'cancel', held.machine);
    await ready(connection);
    const queued = connection.send({ type: 'ADD' }, { requestId: 'queued' });
    connection.cancel();
    expect(await queued.completion).toEqual({ status: 'cancelled', persisted: false });
    expect((await running).status).toBe('stopped');
    expect(connection.getSnapshot().phase).toBe('stopped');
    held.release.resolve();
    const waiting = createMachine({ id: 'park', initial: 'open', states: { open: {} } });
    expect((await runner.start({ runId: 'park', logic: waiting })).status).toBe('waiting');
    expect(runner.attach('park', waiting)).toBeUndefined();
    expect((await new DurableRunner({ backend }).resume('park', waiting)).status).toBe('waiting');
  });

  test('attaches to resume, deduplicates earlier live sends durably and rejects a different definition', async () => {
    const held = heldMachine();
    const backend = new MemoryCheckpointBackend();
    const runner = new DurableRunner({ backend, resolveEffectPolicy: () => ({ policy: 'safe' }) });
    const controller = new AbortController();
    const first = runner.start({ runId: 'resume', logic: held.machine, signal: controller.signal });
    await held.entered.promise;
    const connection = requireConnection(runner, 'resume', held.machine);
    await ready(connection);
    await connection.send({ type: 'ADD', value: 1 }, { requestId: 'once' }).completion;
    controller.abort();
    await first;
    const restored = deferred();
    const resumed = runner.resume('resume', held.machine, { onLive: () => restored.resolve() });
    await restored.promise;
    const active = requireConnection(runner, 'resume', held.machine);
    await ready(active);
    expect(() => runner.attach('resume', createMachine({}))).toThrow(/different logic/);
    const duplicate = await active.send({ type: 'ADD', value: 99 }, { requestId: 'once' })
      .completion;
    expect(duplicate).toEqual({ status: 'duplicate', persisted: false });
    expect(active.getSnapshot().snapshot?.context.values).toEqual([1]);
    const second = active.send({ type: 'ADD', value: 2 }, { requestId: 'twice' });
    expect(await second.completion).toMatchObject({ status: 'applied', persisted: true });
    held.release.resolve();
    expect((await resumed).snapshot.context.values).toEqual([1, 2]);
  });
});

test('onLive accepts early FIFO sends before the first snapshot without polling or another lock', async () => {
  const held = heldMachine();
  const runner = new DurableRunner({
    backend: new MemoryCheckpointBackend(),
    liveEventCapacity: 2,
  });
  const results: Promise<unknown>[] = [];
  const running = runner.start({
    runId: 'early',
    logic: held.machine,
    onLive: (connection) => {
      expect(connection.getSnapshot()).toEqual({ revision: 0, phase: 'opening' });
      results.push(connection.send({ type: 'ADD', value: 1 }, { requestId: 'one' }).completion);
      results.push(connection.send({ type: 'ADD', value: 2 }, { requestId: 'two' }).completion);
      expect(connection.send({ type: 'ADD', value: 3 }, { requestId: 'three' }).accepted).toBe(
        false,
      );
    },
  });
  await held.entered.promise;
  expect(await Promise.all(results)).toEqual([
    { status: 'applied', persisted: true, checkResult: { status: 'accepted' } },
    { status: 'applied', persisted: true, checkResult: { status: 'accepted' } },
  ]);
  const connection = requireConnection(runner, 'early', held.machine);
  expect(connection.getSnapshot().snapshot?.context.values).toEqual([1, 2]);
  held.release.resolve();
  await running;
});

test('a failed live checkpoint never upgrades acknowledgement to persisted and ends queued requests', async () => {
  const held = heldMachine();
  const backend = new MemoryCheckpointBackend();
  const runner = new DurableRunner({ backend });
  const running = runner.start({ runId: 'failed-save', logic: held.machine });
  // Attach the rejection handler before the backend can fail.
  const failure = expect(running).rejects.toThrow('disk full');
  await held.entered.promise;
  const connection = requireConnection(runner, 'failed-save', held.machine);
  await ready(connection);
  vi.spyOn(backend, 'save').mockRejectedValueOnce(new Error('disk full'));
  const receipt = connection.send({ type: 'ADD', value: 1 }, { requestId: 'fail' });
  const queued = connection.send({ type: 'ADD', value: 2 }, { requestId: 'queued' });
  expect(receipt).toMatchObject({ accepted: true, persisted: false });
  expect(await receipt.completion).toEqual({ status: 'failed', persisted: false });
  expect(await queued.completion).toEqual({ status: 'failed', persisted: false });
  await failure;
  expect(connection.getSnapshot().phase).toBe('failed');
  expect(connection.getSnapshot().snapshot?.context.values).toEqual([]);
  held.release.resolve();
});

test('a disposed owner cannot append a late effect result while a fresh owner resumes the same run', async () => {
  const original = heldMachine();
  const backend = new MemoryCheckpointBackend();
  const firstRunner = new DurableRunner({
    backend,
    resolveEffectPolicy: () => ({ policy: 'safe' }),
  });
  const first = firstRunner.start({ runId: 'owner-race', logic: original.machine });
  await original.entered.promise;
  const connection = requireConnection(firstRunner, 'owner-race', original.machine);
  await ready(connection);
  connection.cancel();
  expect((await first).status).toBe('stopped');
  const recovered = heldMachine();
  const nextRunner = new DurableRunner({
    backend,
    resolveEffectPolicy: () => ({ policy: 'safe' }),
  });
  const resumed = nextRunner.resume('owner-race', recovered.machine);
  await recovered.entered.promise;
  const active = requireConnection(nextRunner, 'owner-race', recovered.machine);
  await ready(active);
  const before = await backend.loadEffects('owner-race');
  const append = vi.spyOn(backend, 'appendEffectEvent');
  original.release.resolve();
  // One event-loop turn lets the old effect's promise and its journal continuations settle.
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(append).not.toHaveBeenCalled();
  expect(await backend.loadEffects('owner-race')).toEqual(before);
  expect(
    await active.send({ type: 'ADD', value: 7 }, { requestId: 'new-owner' }).completion,
  ).toMatchObject({ status: 'applied', persisted: true });
  recovered.release.resolve();
  expect((await resumed).snapshot.context.values).toEqual([7]);
});

test('checkpoint completion wins over cancellation triggered by its published snapshot', async () => {
  const held = heldMachine();
  const runner = new DurableRunner({ backend: new MemoryCheckpointBackend() });
  const running = runner.start({ runId: 'snapshot-cancel', logic: held.machine });
  await held.entered.promise;
  const connection = requireConnection(runner, 'snapshot-cancel', held.machine);
  await ready(connection);
  connection.subscribe((view) => {
    if (view.snapshot?.context.values.length === 1) {
      connection.cancel();
    }
  });
  const result = await connection.send({ type: 'ADD', value: 1 }, { requestId: 'saved' })
    .completion;
  expect(result).toMatchObject({ status: 'applied', persisted: true });
  expect((await running).status).toBe('stopped');
  held.release.resolve();
});
