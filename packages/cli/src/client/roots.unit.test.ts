import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import type { RunView, ZedflowClient } from '@zf/client';
import { test, expect, vi } from 'vite-plus/test';
import { globalHost, requireRoot } from './roots.ts';
import { exposedHost } from './grants.ts';

const view: RunView = {
  rootId: 'one',
  runId: 'child',
  machineId: 'a',
  version: 4,
  status: 'waiting',
  state: 'pending',
  data: {},
  events: ['GO'],
  live: false,
  interactive: true,
};
const sample: ZedflowClient = {
  roots: async () => [{ id: 'one' }],
  machines: async () => [],
  runs: async () => ({ items: [view] }),
  read: async () => view,
  subscribe: async (_, receive) => {
    receive({ type: 'snapshot', view });
    return () => {};
  },
  check: async () => ({ status: 'unknown' }),
  send: async () => ({ status: 'applied', persisted: true }),
  start: async () => view,
  resume: async () => view,
};

test('requires the exact root directory and opens only a declared host, once across simultaneous requests', async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'roots-'));
  try {
    const paths = new ScopePaths({ globalDir: root, cwd: root });
    await mkdir(join(root, 'first', '.zedflow'), { recursive: true });
    await mkdir(join(root, 'first', 'child'));
    await writeFile(
      paths.configFile('global'),
      `export default { roots: { one:'first', two:'absent' } };`,
    );
    const factory = vi.fn(async () => sample);
    const host = await globalHost(paths, factory);
    expect(await host.roots()).toEqual([{ id: 'one' }, { id: 'two' }]);
    await expect(requireRoot(paths, 'first/child')).rejects.toThrow(
      'No .zedflow directory found in first/child',
    );
    await expect(host.machines({ rootId: 'first' })).rejects.toThrow('Unknown root');
    await expect(host.machines({ rootId: 'two' })).rejects.toThrow('No .zedflow');
    expect(factory).not.toHaveBeenCalled();
    await Promise.all([host.machines(view), host.read(view)]);
    expect(factory).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ cwd: join(root, 'first') }),
      'one',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('keeps launches and control independent and never advertises an interactive read-only run', async () => {
  const host = exposedHost(sample, {});
  expect(host.start).toBeUndefined();
  expect(host.send).toBeUndefined();
  expect(host.check).toBeUndefined();
  expect(host.resume).toBeUndefined();
  expect((await host.runs({ rootId: 'one', limit: 1 })).items[0]?.interactive).toBe(false);
  expect(await host.read(view)).toMatchObject({ events: [], interactive: false });
  const observe = vi.fn();
  const release = await host.subscribe(view, observe);
  expect(observe).toHaveBeenCalledWith({
    type: 'snapshot',
    view: { ...view, events: [], interactive: false },
  });
  release();
  const control = exposedHost(sample, { allowControl: true });
  expect(control.start).toBeUndefined();
  expect((await control.read(view)).interactive).toBe(true);
  expect(control.send).toBeDefined();
  expect(control.check).toBeDefined();
  const launch = exposedHost(sample, { allowStart: true });
  expect(launch.send).toBeUndefined();
  expect(await launch.start?.({ rootId: 'one', machineId: 'a', requestId: 'k' })).toMatchObject({
    interactive: false,
  });
});
