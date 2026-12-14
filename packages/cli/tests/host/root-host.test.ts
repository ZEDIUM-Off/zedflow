import { afterEach, describe, expect, test } from 'vite-plus/test';
import { connectRun, type RunUpdate } from '@zf/client';
import { createRootHost } from '../../src/host/index.ts';
import { cleanup, counterSource, fixture, requireRun } from './fixtures.ts';

afterEach(cleanup);

describe('createRootHost', () => {
  test('uses real durable storage, two observers, waiting wakeups and restart-safe deduplication', async () => {
    const { host, ctx, hostOptions } = await fixture();
    const run = requireRun(
      await host.start?.({ rootId: 'root', machineId: 'counter', requestId: 'start' }),
    );
    expect(Object.keys(run).sort()).toEqual([
      'interactive',
      'live',
      'machineId',
      'rootId',
      'runId',
      'status',
    ]);
    const target = { rootId: 'root', runId: run.runId };
    await expect.poll(async () => (await host.read(target)).status).toBe('waiting');
    const one = await connectRun(host, target);
    const two: RunUpdate[] = [];
    const stopTwo = await host.subscribe(target, (update) => two.push(update));
    expect(two[0]?.type).toBe('snapshot');
    const before = one.view.get().version;
    const result = await host.send?.({ ...target, requestId: 'add', event: { type: 'ADD' } });
    expect(result).toMatchObject({ status: 'applied', persisted: true });
    await expect.poll(() => one.view.get().data['count']).toBe(1);
    expect(one.view.get().version).toBeGreaterThan(before);
    one.disconnect();
    const count = two.length;
    expect(
      await host.send?.({ ...target, requestId: 'add-2', event: { type: 'ADD' } }),
    ).toMatchObject({ status: 'applied', persisted: true });
    expect((await host.read(target)).data).toEqual({ count: 2 });
    await expect.poll(() => two.length).toBeGreaterThan(count);
    stopTwo();
    await expect.poll(async () => (await host.read(target)).status).toBe('waiting');
    const reopened = await createRootHost(ctx, hostOptions);
    expect((await reopened.read(target)).data).toEqual({ count: 2 });
    expect(
      await reopened.send?.({ ...target, requestId: 'add', event: { type: 'ADD' } }),
    ).toMatchObject({ status: 'duplicate', persisted: false });
    expect((await reopened.read(target)).data).toEqual({ count: 2 });
    expect(
      await reopened.start?.({ rootId: 'root', machineId: 'counter', requestId: 'start' }),
    ).toMatchObject({ runId: run.runId });
    expect(await reopened.query?.({ ...target, name: 'count', limit: 1 })).toEqual({ items: [2] });
    expect(JSON.stringify(await reopened.read(target))).not.toContain('private-context');
  });

  test('checks authority, input and events before loading paths or applying commands', async () => {
    const { host } = await fixture();
    await expect(
      host.start?.({ rootId: 'elsewhere', machineId: 'counter', requestId: 'x' }),
    ).rejects.toThrow(/Root/);
    await expect(
      host.start?.({ rootId: 'root', machineId: './evil.ts', requestId: 'x' }),
    ).rejects.toThrow(/registered/);
    await expect(
      host.start?.({
        rootId: 'root',
        machineId: 'counter',
        requestId: 'x',
        input: { prompt: 'no' },
      }),
    ).rejects.toThrow(/empty input/);
    const run = await host.start?.({
      rootId: 'root',
      machineId: 'counter',
      requestId: 'okay',
    });
    if (run === undefined) {
      throw new Error('Missing start');
    }
    const target = { rootId: 'root', runId: run.runId };
    await expect(
      host.send?.({ ...target, requestId: 'bad', event: { type: 'ADD', secret: true } }),
    ).rejects.toThrow(/Invalid public event/);
    await expect(host.send?.({ ...target, requestId: '', event: { type: 'ADD' } })).rejects.toThrow(
      /requestId/,
    );
    await expect(host.query?.({ ...target, name: 'context', limit: 1 })).rejects.toThrow(
      /declared/,
    );
    await expect(host.runs({ rootId: 'root', limit: 1001 })).rejects.toThrow(/limit/);
    await expect(host.read({ rootId: 'elsewhere', runId: run.runId })).rejects.toThrow(/Root/);
    expect((await host.read(target)).data).toEqual({ count: 0 });
  });

  test('rejects aliases and cross-machine requestId reuse, including after host restart', async () => {
    const source = counterSource.replace(
      'machines: { counter }',
      "machines: { counter, alias: counter, other: createMachine({ id: 'other', initial: 'idle', states: { idle: {} } }) }",
    );
    const { host, ctx, hostOptions } = await fixture({ source });
    await expect(
      host.start?.({ rootId: 'root', machineId: 'alias', requestId: 'alias' }),
    ).rejects.toThrow(/identity/);
    await host.start?.({ rootId: 'root', machineId: 'counter', requestId: 'same' });
    await expect(
      host.start?.({ rootId: 'root', machineId: 'other', requestId: 'same' }),
    ).rejects.toThrow(/different machine/);
    const reopened = await createRootHost(ctx, hostOptions);
    await expect(
      reopened.start?.({ rootId: 'root', machineId: 'other', requestId: 'same' }),
    ).rejects.toThrow(/different machine/);
  });

  test('without a definition exposes structural metadata and only empty-input start', async () => {
    const { host } = await fixture({ definitions: {} });
    const run = await host.start?.({
      rootId: 'root',
      machineId: 'counter',
      requestId: 'plain',
    });
    if (run === undefined) {
      throw new Error('Missing start');
    }
    const target = { rootId: 'root', runId: run.runId };
    expect(await host.read(target)).toMatchObject({ data: {}, events: [], interactive: false });
    await expect(
      host.send?.({ ...target, requestId: 'bad', event: { type: 'ADD' } }),
    ).rejects.toThrow(/no public event/);
  });
});
