import { expect, test, vi } from 'vite-plus/test';
import type { RunView, ZedflowClient } from './endpoint.ts';
import { rootClient } from './root.ts';

test('binds catalog reads and optional starts to one definition without inventing run state', async () => {
  const view: RunView = {
    rootId: 'r',
    runId: 'run',
    machineId: 'a',
    live: false,
    interactive: false,
    status: 'done',
    version: 3,
    state: 'final',
    events: [],
    data: {},
  };
  const runs = vi.fn(async () => ({ items: [view] }));
  const start = vi.fn(async () => view);
  const host: ZedflowClient = {
    roots: async () => [],
    machines: async () => [{ id: 'a' }, { id: 'b' }],
    runs,
    read: async () => view,
    subscribe: async () => () => {},
  };
  const root = await rootClient(host, { rootId: 'r' });
  expect(root.machines['a']?.start).toBeUndefined();
  expect(await root.machines['b']?.runs.get('run')).toBeUndefined();
  await root.machines['a']?.runs.list({ limit: 5 });
  expect(runs).toHaveBeenCalledWith({ rootId: 'r', machineId: 'a', limit: 5 });
  const writable = await rootClient({ ...host, start }, { rootId: 'r' });
  await writable.machines['a']?.start?.({ requestId: 'new' });
  expect(start).toHaveBeenCalledWith({ rootId: 'r', machineId: 'a', requestId: 'new' });
});
