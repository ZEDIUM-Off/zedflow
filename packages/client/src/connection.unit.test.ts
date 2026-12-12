import { expect, test, vi } from 'vite-plus/test';
import { connectRun } from './connection.ts';
import type { RunUpdate, RunView, ZedflowClient } from './endpoint.ts';

const target = { projectId: 'factory', runId: 'root' };
const view: RunView = {
  ...target,
  machineId: 'work',
  status: 'waiting',
  state: 'idle',
  version: 1,
  live: false,
  interactive: false,
  events: [],
  data: {},
};
const host = (subscribe: ZedflowClient['subscribe']): ZedflowClient => ({
  projects: async () => [],
  machines: async () => [],
  runs: async () => ({ items: [] }),
  read: async () => {
    throw new Error('Racy pull');
  },
  subscribe,
});

test('shares a coherent subscription and closes without stopping the run', async () => {
  const stop = vi.fn();
  let notify: ((update: RunUpdate) => void) | undefined;
  const client = host(async (_, receive) => {
    notify = receive;
    receive({ type: 'snapshot', view });
    return stop;
  });
  const connection = await connectRun(client, target);
  const observed: number[] = [];
  const events: string[] = [];
  const release = connection.view
    .select((current) => current.version)
    .subscribe((v) => observed.push(v));
  const unlisten = connection.updates.on('activity', ({ event }) => events.push(event.type));
  notify?.({ type: 'activity', event: { type: 'work' } });
  notify?.({ type: 'snapshot', view: { ...view, version: 4 } });
  notify?.({ type: 'snapshot', view });
  connection.disconnect();
  connection.disconnect();
  notify?.({ type: 'snapshot', view: { ...view, version: 5 } });
  expect(observed).toEqual([1, 4]);
  expect(events).toEqual(['work']);
  expect(stop).toHaveBeenCalledOnce();
  release();
  unlisten();
});

test('rolls back a subscription with no authoritative snapshot', async () => {
  const stop = vi.fn();
  await expect(
    connectRun(
      host(async () => stop),
      target,
    ),
  ).rejects.toThrow('initial');
  expect(stop).toHaveBeenCalledOnce();
});

test('rejects invalid snapshots and releases the subscription even if the host isolates callback failures', async () => {
  for (const invalid of [
    { ...view, version: -1 },
    { ...view, runId: 'other' },
    { ...view, projectId: 'elsewhere' },
  ]) {
    const stop = vi.fn();
    await expect(
      connectRun(
        host(async (_, notify) => {
          notify({ type: 'snapshot', view: invalid });
          return stop;
        }),
        target,
      ),
    ).rejects.toThrow();
    expect(stop).toHaveBeenCalledOnce();
  }
});

test('forwards gaps and ends pending readers on disconnect, even with a throwing observer', async () => {
  let notify: ((update: RunUpdate) => void) | undefined;
  const connection = await connectRun(
    host(async (_, receive) => {
      notify = receive;
      receive({ type: 'snapshot', view });
      return () => {};
    }),
    target,
  );
  const stop = connection.updates.subscribe(() => {
    throw Error('observer');
  });
  const stream = connection.updates.stream();
  const gap = stream.next();
  notify?.({ type: 'gap', dropped: 3 });
  expect(await gap).toMatchObject({ value: { value: { type: 'gap', dropped: 3 } } });
  const pending = stream.next();
  connection.disconnect();
  expect((await pending).done).toBe(true);
  stop();
});

test('observes updates before the subscription acknowledgement, in order, without replay', async () => {
  const updates: RunUpdate[] = [];
  const first: RunUpdate = { type: 'snapshot', view };
  const delta: RunUpdate = { type: 'emitted', event: { type: 'text', text: 'early' } };
  const connection = await connectRun(
    host(async (_, notify) => {
      notify(first);
      notify(delta);
      await Promise.resolve();
      notify({ type: 'snapshot', view: { ...view, version: 2 } });
      return () => {};
    }),
    target,
    (update) => updates.push(update),
  );
  expect(updates).toEqual([first, delta, { type: 'snapshot', view: connection.view.get() }]);
  expect(connection.view.get().version).toBe(2);
  const late = vi.fn();
  connection.updates.subscribe(late);
  expect(late).not.toHaveBeenCalled();
  connection.disconnect();
});

test('rejects attachments that deliver activity before the first snapshot', async () => {
  const stop = vi.fn();
  await expect(
    connectRun(
      host(async (_, notify) => {
        notify({ type: 'activity', event: { type: 'early' } });
        notify({ type: 'snapshot', view });
        return stop;
      }),
      target,
    ),
  ).rejects.toThrow('initial');
  expect(stop).toHaveBeenCalledOnce();
});
