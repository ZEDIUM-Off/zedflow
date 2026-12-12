import { expect, test, vi } from 'vite-plus/test';
import { createAsyncLogic, setup, types, type AnyActorLogic } from 'xstate';
import { DurableRunner, MemoryCheckpointBackend, type LiveRunConnection } from '../../src/index.ts';

const deferred = () => {
  const box: { resolve: () => void } = { resolve: () => undefined };
  const promise = new Promise<void>((resolve) => {
    box.resolve = resolve;
  });
  return { ...box, promise };
};

const heldMachine = (onAdd: (value: number) => void) => {
  const entered = deferred();
  const release = deferred();
  const work = createAsyncLogic({
    run: async () => {
      entered.resolve();
      await release.promise;
    },
  });
  const machine = setup({
    schemas: {
      context: types<{ values: number[] }>(),
      events: { ADD: types<{ value: number }>() },
    },
  }).createMachine({
    id: 'cancelLive',
    context: { values: [] as number[] },
    initial: 'working',
    states: {
      working: {
        invoke: { src: work, onDone: { target: 'done' } },
        on: {
          ADD: ({ context, event }, enq) => {
            enq(onAdd, event.value);
            return { context: { values: [...context.values, event.value] } };
          },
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

const gateBackend = (backend: MemoryCheckpointBackend, stage: 'admit' | 'save') => {
  const entered = deferred();
  const release = deferred();
  if (stage === 'admit') {
    const admit = backend.admitRequest.bind(backend);
    vi.spyOn(backend, 'admitRequest').mockImplementationOnce(async (key, record) => {
      entered.resolve();
      await release.promise;
      return admit(key, record);
    });
  } else {
    const save = backend.save.bind(backend);
    vi.spyOn(backend, 'save').mockImplementationOnce(async (record) => {
      entered.resolve();
      await release.promise;
      return save(record);
    });
  }
  return { entered, release };
};

const verifyRestoredRequest = async (
  backend: MemoryCheckpointBackend,
  runId: string,
  held: ReturnType<typeof heldMachine>,
) => {
  const effects = await backend.loadEffects(runId);
  expect(
    Object.values(effects?.entries ?? {}).filter((entry) => entry.key.startsWith('action:')),
  ).toEqual([expect.objectContaining({ status: 'committed' })]);
  const nextRunner = new DurableRunner({
    backend,
    resolveEffectPolicy: () => ({ policy: 'safe' }),
  });
  const opened = deferred();
  const resumed = nextRunner.resume(runId, held.machine, { onLive: () => opened.resolve() });
  await opened.promise;
  const active = requireConnection(nextRunner, runId, held.machine);
  await ready(active);
  expect(
    await active.send({ type: 'ADD', value: 8 }, { requestId: 'admitted' }).completion,
  ).toEqual({ status: 'duplicate', persisted: false });
  held.release.resolve();
  expect((await resumed).snapshot.context.values).toEqual([7]);
  expect((await backend.load(runId))?.checkpoint.snapshot).toMatchObject({
    context: { values: [7] },
  });
};

for (const stage of ['admit', 'save'] as const) {
  for (const cancellation of ['connection', 'signal'] as const) {
    test(`commits admitted work when ${cancellation} cancellation lands during ${stage}`, async () => {
      const effect = vi.fn<(value: number) => void>();
      const held = heldMachine(effect);
      const backend = new MemoryCheckpointBackend();
      const runner = new DurableRunner({
        backend,
        resolveEffectPolicy: () => ({ policy: 'safe' }),
      });
      const controller = new AbortController();
      const runId = `cancel-${stage}-${cancellation}`;
      const running = runner.start({ runId, logic: held.machine, signal: controller.signal });
      await held.entered.promise;
      const connection = requireConnection(runner, runId, held.machine);
      await ready(connection);
      const { entered, release } = gateBackend(backend, stage);
      const receipt = connection.send({ type: 'ADD', value: 7 }, { requestId: 'admitted' });
      const settled = vi.fn();
      void receipt.completion.then(settled);
      await entered.promise;
      const queued = connection.send({ type: 'ADD', value: 99 }, { requestId: 'untaken' });
      expect((await backend.load(runId))?.checkpoint.snapshot).toMatchObject({
        context: { values: [] },
      });
      if (cancellation === 'connection') {
        connection.cancel();
        expect(await queued.completion).toEqual({ status: 'cancelled', persisted: false });
      } else {
        controller.abort();
      }
      await Promise.resolve();
      expect(settled).not.toHaveBeenCalled();
      expect(effect).not.toHaveBeenCalled();
      release.resolve();
      expect(await receipt.completion).toMatchObject({ status: 'applied', persisted: true });
      expect(await queued.completion).toEqual({ status: 'cancelled', persisted: false });
      expect((await running).snapshot.context.values).toEqual([7]);
      expect(connection.getSnapshot().phase).toBe('stopped');
      expect(effect).toHaveBeenCalledExactlyOnceWith(7);
      expect(await backend.loadRequest(`send:${runId}:admitted`)).toBeDefined();
      expect(await backend.loadRequest(`send:${runId}:untaken`)).toBeUndefined();
      expect((await backend.load(runId))?.checkpoint.snapshot).toMatchObject({
        context: { values: [7] },
      });
      await verifyRestoredRequest(backend, runId, held);
      expect(effect).toHaveBeenCalledExactlyOnceWith(7);
    });
  }
}
