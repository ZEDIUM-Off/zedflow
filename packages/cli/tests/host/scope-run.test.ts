import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import type { RunUpdate } from '@zf/client';
import { DurableRunner, openFsBackend } from '@zf/durable';
import { createMachine } from 'xstate';
import { createProjectHost, scopeRun } from '../../src/host/index.ts';
import { cleanup, fixture } from './fixtures.ts';

afterEach(cleanup);

describe('scopeRun', () => {
  test('filters descendants before paging and permits only root control without projecting outsiders', async () => {
    const { host, root } = await scopeFixture();
    const read = vi.fn(host.read);
    const scoped = scopeRun({ ...host, read }, root);
    expect(scoped.start).toBeUndefined();
    const first = await scoped.runs({ projectId: 'project', limit: 1 });
    const second = await scoped.runs({
      projectId: 'project',
      limit: 1,
      cursor: first.nextCursor ?? '',
    });
    expect(first.items).toHaveLength(1);
    expect(second.items).toHaveLength(1);
    const all = await scoped.runs({ projectId: 'project', limit: 20 });
    expect(new Set(all.items.map((run) => run.runId))).toEqual(
      new Set([root.runId, 'child', 'grandchild']),
    );
    expect(all.items.find((run) => run.runId === 'child')?.interactive).toBe(false);
    await expect(scoped.read({ projectId: 'project', runId: 'outsider' })).rejects.toThrow(
      /ancestry/,
    );
    expect(read).not.toHaveBeenCalled();
    await expect(scoped.read({ projectId: 'elsewhere', runId: root.runId })).rejects.toThrow(
      /Project/,
    );
    expect(await scoped.read({ projectId: 'project', runId: 'child' })).toMatchObject({
      interactive: false,
      events: [],
    });
    const snapshots: RunUpdate[] = [];
    const stop = await scoped.subscribe({ projectId: 'project', runId: 'grandchild' }, (update) =>
      snapshots.push(update),
    );
    expect(snapshots[0]).toMatchObject({
      type: 'snapshot',
      view: { interactive: false, events: [] },
    });
    stop();
    await expect(
      scoped.send?.({
        projectId: 'project',
        runId: 'child',
        requestId: 'denied',
        event: { type: 'ADD' },
      }),
    ).rejects.toThrow(/root run/);
    expect(
      await scoped.send?.({ ...root, requestId: 'root-add', event: { type: 'ADD' } }),
    ).toMatchObject({ persisted: true });
  });

  test('a child with a registered machine id cannot be controlled through a broader host', async () => {
    const { host } = await scopeFixture();
    const target = { projectId: 'project', runId: 'child' };
    expect(await host.read(target)).toMatchObject({ interactive: false, events: [] });
    await expect(
      host.send?.({ ...target, requestId: 'blocked', event: { type: 'ADD' } }),
    ).rejects.toThrow(/parent/);
    await expect(host.resume?.(target)).rejects.toThrow(/parent/);
    await expect(host.check?.({ ...target, event: { type: 'ADD' } })).rejects.toThrow(/parent/);
  });

  test('rootRunId applies the same scope without start capability', async () => {
    const { root, ctx, hostOptions } = await scopeFixture();
    const rooted = await createProjectHost(ctx, { ...hostOptions, rootRunId: root.runId });
    expect(rooted.start).toBeUndefined();
    expect((await rooted.runs({ projectId: 'project', limit: 20 })).items).toHaveLength(3);
  });

  test('machine scope restricts runs and start to its registered id', async () => {
    const { ctx, hostOptions } = await fixture();
    const host = await createProjectHost(ctx, { ...hostOptions, machineId: 'counter' });
    expect((await host.machines({ projectId: 'project' })).map((machine) => machine.id)).toEqual([
      'counter',
    ]);
    await expect(
      host.start?.({ projectId: 'project', machineId: 'agent', requestId: 'agent' }),
    ).rejects.toThrow(/scope/);
  });
});

const scopeFixture = async () => {
  const { host, ctx, hostOptions } = await fixture();
  const root = await host.start?.({
    projectId: 'project',
    machineId: 'counter',
    requestId: 'root',
  });
  if (root === undefined) {
    throw new Error('Missing start');
  }
  await expect.poll(async () => (await host.read(root)).status).toBe('waiting');
  const runner = await DurableRunner.open(openFsBackend(ctx.paths.runsDir('project')));
  const logic = createMachine({ id: 'counter', initial: 'open', states: { open: {} } });
  const child = await runner.start({ runId: 'child', logic, parentRunId: root.runId });
  await runner.start({ runId: 'grandchild', logic, parentRunId: child.runId });
  await runner.start({ runId: 'outsider', logic });
  return { host, ctx, hostOptions, root };
};
