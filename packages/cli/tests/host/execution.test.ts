import { afterEach, expect, test, vi } from 'vite-plus/test';
import type { RunInfo, RunUpdate } from '@zf/client';
import { DurableRunner, openMemoryBackend } from '@zf/durable';
import { createMachine } from 'xstate';
import { HostCatalog } from '../../src/host/catalog.ts';
import { HostExecution } from '../../src/host/execution.ts';
import { HostReader } from '../../src/host/reader.ts';
import { RunViews } from '../../src/host/views.ts';
import { createProjectHost } from '../../src/host/index.ts';
import { cleanup, counterDefinition, counterSource, fixture, requireRun } from './fixtures.ts';

afterEach(() => {
  vi.restoreAllMocks();
  return cleanup();
});

const services = async () => {
  const { ctx, hostOptions } = await fixture();
  const catalog = new HostCatalog(hostOptions);
  await catalog.initialize(ctx);
  const views = new RunViews(catalog, hostOptions);
  const reader = new HostReader(catalog, views, hostOptions);
  const execution = new HostExecution(catalog, reader, views, hostOptions);
  return { catalog, views, reader, execution, ctx, hostOptions };
};

const request = { projectId: 'project', machineId: 'counter', requestId: 'start' };

test('subscribe delivers a newer view accepted during the initial delivery', async () => {
  const { execution, reader, views } = await services();
  const run = await execution.start(request);
  const updates: RunUpdate[] = [];
  const stop = await reader.subscribe(run, (update) => {
    updates.push(update);
    if (updates.length === 1) {
      views.accept(run, { value: 'newer', context: { count: 10 } }, 'race');
    }
  });
  expect(updates).toHaveLength(2);
  expect(updates[1]).toMatchObject({ type: 'snapshot', view: { data: { count: 10 } } });
  stop();
});

test('machine scope rejects index identity before loading a foreign checkpoint', async () => {
  const { ctx, hostOptions } = await fixture();
  const catalog = new HostCatalog({ ...hostOptions, machineId: 'counter' });
  await catalog.initialize(ctx);
  const runner = catalog.machine('counter').runner;
  await runner.start({
    runId: 'foreign',
    logic: createMachine({ id: 'foreign', initial: 'idle', states: { idle: {} } }),
  });
  const load = vi.spyOn(runner.backend, 'load');
  await expect(catalog.locate('foreign')).rejects.toThrow(/machine scope/);
  expect(load).not.toHaveBeenCalled();
});

test('resume and send use the located backend rather than the machine default', async () => {
  const { catalog, execution, reader } = await services();
  const machine = catalog.machine('counter');
  const elsewhere = new DurableRunner({ backend: openMemoryBackend() });
  catalog.runners.add(elsewhere);
  await elsewhere.start({ runId: 'relocated', logic: machine.env.logic });
  const target = { projectId: 'project', runId: 'relocated' };
  expect(await execution.resume(target)).toMatchObject({ runId: target.runId });
  expect(
    await execution.send({ ...target, requestId: 'add', event: { type: 'ADD' } }),
  ).toMatchObject({ status: 'applied' });
  expect((await reader.read(target)).data).toEqual({ count: 1 });
  expect(await machine.runner.backend.load(target.runId)).toBeUndefined();
});

test('start retries discard failures and return fresh exact RunInfo without view fields', async () => {
  const { catalog, execution, reader } = await services();
  vi.spyOn(catalog.admissions.backend, 'admitRequest').mockRejectedValueOnce(
    new Error('transient'),
  );
  await expect(execution.start(request)).rejects.toThrow('transient');
  const run = await execution.start(request);
  await execution.send({ ...run, requestId: 'stop', event: { type: 'STOP' } });
  await expect.poll(async () => (await reader.read(run)).status).toBe('done');
  const duplicate = await execution.start(request);
  expect(duplicate).toMatchObject({ runId: run.runId, status: 'done', live: false });
  expect(
    Object.keys(duplicate).every((key) =>
      [
        'projectId',
        'runId',
        'machineId',
        'status',
        'live',
        'interactive',
        'parentRunId',
        'createdAt',
        'updatedAt',
      ].includes(key),
    ),
  ).toBe(true);
  expect(await execution.send({ ...run, requestId: 'stop', event: { type: 'STOP' } })).toEqual({
    status: 'duplicate',
    persisted: false,
  });
});

test('orphan admissions fail closed without initializing any machine', async () => {
  const { catalog, execution } = await services();
  await catalog.admissions.backend.admitRequest('start:orphan', {
    requestId: 'orphan',
    runId: 'orphan',
    kind: 'start',
    admittedAt: new Date().toISOString(),
  });
  await expect(execution.start({ ...request, requestId: 'orphan' })).rejects.toThrow(
    /Run not found/,
  );
  expect(await catalog.machine('counter').runner.backend.load('orphan')).toBeUndefined();
});

test('two hosts racing cross-machine start admissions never restore or inspect the other identity', async () => {
  const source = counterSource.replace(
    'machines: { counter }',
    "machines: { counter, other: createMachine({ id: 'other', initial: 'idle', states: { idle: {} } }) }",
  );
  const { host, ctx, hostOptions } = await fixture({ source });
  const otherHost = await createProjectHost(ctx, hostOptions);
  const start = vi.spyOn(DurableRunner.prototype, 'start');
  const results = await Promise.allSettled([
    host.start?.(request),
    otherHost.start?.({ ...request, machineId: 'other' }),
  ]);
  const successes = results.filter((result) => result.status === 'fulfilled');
  expect(successes).toHaveLength(1);
  expect(start).toHaveBeenCalledTimes(1);
  expect(start.mock.calls[0]?.[0].requestId).toBeUndefined();
  const runs = await host.runs({ projectId: 'project', limit: 100 });
  expect(runs.items).toHaveLength(1);
  const winner = runs.items[0];
  expect(winner).toBeDefined();
  if (winner === undefined) {
    throw new Error('Missing winner');
  }
  expect((await host.read(winner)).machineId).toBe(winner.machineId);
  await expect(
    otherHost.start?.({
      ...request,
      machineId: winner.machineId === 'counter' ? 'other' : 'counter',
    }),
  ).rejects.toThrow(/different machine/);
});

test('view retention evicts unobserved historical records without resetting versions', async () => {
  const { views } = await services();
  const info: RunInfo = {
    ...request,
    runId: 'old',
    status: 'waiting',
    live: false,
    interactive: false,
  };
  const first = views.accept(info, {}, 'old');
  for (let index = 0; index < 140; index += 1) {
    views.accept({ ...info, runId: `run-${String(index)}` }, {}, 'stored');
  }
  expect(views.current('old')).toBeUndefined();
  expect(views.accept(info, {}, 'old').version).toBeGreaterThan(first.version);
});

test('ephemeral runs can resume and send through their original memory backend', async () => {
  const { ctx, hostOptions } = await fixture();
  const host = await createProjectHost(ctx, {
    ...hostOptions,
    flags: { ...hostOptions.flags, ephemeral: true },
  });
  const run = requireRun(await host.start?.(request));
  await expect.poll(async () => (await host.read(run)).status).toBe('waiting');
  expect(await host.resume?.(run)).toMatchObject({ runId: run.runId });
  expect(await host.send?.({ ...run, requestId: 'add', event: { type: 'ADD' } })).toMatchObject({
    status: 'applied',
  });
  expect((await host.read(run)).data).toEqual({ count: 1 });
});

test('same-machine starts racing across hosts converge on the admitted run', async () => {
  const { host, ctx, hostOptions } = await fixture();
  const second = await createProjectHost(ctx, hostOptions);
  const start = vi.spyOn(DurableRunner.prototype, 'start');
  await Promise.allSettled([host.start?.(request), second.start?.(request)]);
  const one = requireRun(await host.start?.(request));
  const two = requireRun(await second.start?.(request));
  expect(two.runId).toBe(one.runId);
  expect(start).toHaveBeenCalledTimes(1);
  expect((await host.runs({ projectId: 'project', limit: 10 })).items).toHaveLength(1);
});

test('released live records do not pin unobserved stale views in the retention cache', async () => {
  const { views } = await services();
  const info: RunInfo = {
    ...request,
    runId: 'released',
    status: 'running',
    live: true,
    interactive: true,
  };
  views.accept(info, {}, 'live');
  views.release(info.runId);
  for (let index = 0; index < 140; index += 1) {
    views.accept({ ...info, runId: `stored-${String(index)}`, live: false }, {}, 'stored');
  }
  expect(views.current(info.runId)).toBeUndefined();
});

test('a projection failure after admission does not cache the failed start result', async () => {
  const project = vi.fn(counterDefinition.project).mockImplementationOnce(() => {
    throw new Error('one projection failure');
  });
  const { host } = await fixture({ definitions: { counter: { ...counterDefinition, project } } });
  await expect(host.start?.(request)).rejects.toThrow('one projection failure');
  const retry = requireRun(await host.start?.(request));
  expect(retry).toMatchObject({ machineId: 'counter' });
  expect((await host.runs({ projectId: 'project', limit: 10 })).items).toHaveLength(1);
});
