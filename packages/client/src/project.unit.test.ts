import { expect, test, vi } from 'vite-plus/test';
import type { RunView, ZedflowClient } from './endpoint.ts';
import { projectClient } from './project.ts';

test('binds catalog reads and optional starts to one definition without inventing run state', async () => {
  const view: RunView = {
    projectId: 'p',
    runId: 'r',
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
    projects: async () => [],
    machines: async () => [{ id: 'a' }, { id: 'b' }],
    runs,
    read: async () => view,
    subscribe: async () => () => {},
  };
  const project = await projectClient(host, { projectId: 'p' });
  expect(project.machines['a']?.start).toBeUndefined();
  expect(await project.machines['b']?.runs.get('r')).toBeUndefined();
  await project.machines['a']?.runs.list({ limit: 5 });
  expect(runs).toHaveBeenCalledWith({ projectId: 'p', machineId: 'a', limit: 5 });
  const writable = await projectClient({ ...host, start }, { projectId: 'p' });
  await writable.machines['a']?.start?.({ requestId: 'new' });
  expect(start).toHaveBeenCalledWith({ projectId: 'p', machineId: 'a', requestId: 'new' });
});
