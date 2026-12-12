import { afterEach, describe, expect, test } from 'vite-plus/test';
import { cleanup, counterDefinition, fixture, requireRun } from './fixtures.ts';

afterEach(cleanup);

describe('host public controls', () => {
  test('concurrent waiting deliveries share one writer and retain all admitted events', async () => {
    const { host } = await fixture();
    const run = requireRun(
      await host.start?.({ projectId: 'project', machineId: 'counter', requestId: 'start' }),
    );
    await expect.poll(async () => (await host.read(run)).status).toBe('waiting');
    const results = await Promise.all(
      ['one', 'two', 'three'].map(async (requestId) =>
        host.send?.({ ...run, requestId, event: { type: 'ADD' } }),
      ),
    );
    for (const result of results) {
      expect(result).toMatchObject({ status: 'applied', persisted: true });
    }
    expect((await host.read(run)).data).toEqual({ count: 3 });
    const versions: number[] = [];
    const stop = await host.subscribe(run, (update) => {
      if (update.type === 'snapshot') {
        versions.push(update.view.version);
      }
    });
    await host.send?.({ ...run, requestId: 'four', event: { type: 'ADD' } });
    await expect.poll(async () => (await host.read(run)).status).toBe('waiting');
    stop();
    expect(versions.length).toBeGreaterThan(1);
    expect(
      versions.every((version, index) => index === 0 || version > Number(versions[index - 1])),
    ).toBe(true);
  });

  test('native rejection does not persist or disclose arbitrary rejection payloads; terminal sends cannot resume', async () => {
    const { host } = await fixture();
    const run = requireRun(
      await host.start?.({ projectId: 'project', machineId: 'counter', requestId: 'start' }),
    );
    const rejected = await host.send?.({ ...run, requestId: 'deny', event: { type: 'DENY' } });
    expect(rejected).toMatchObject({
      status: 'rejected',
      persisted: false,
      checkResult: { status: 'rejected' },
    });
    expect(JSON.stringify(rejected)).not.toContain('private-rejection');
    expect((await host.read(run)).data).toEqual({ count: 0 });
    expect(await host.send?.({ ...run, requestId: 'stop', event: { type: 'STOP' } })).toMatchObject(
      { persisted: true },
    );
    await expect.poll(async () => (await host.read(run)).status).toBe('done');
    expect(await host.read(run)).toMatchObject({ live: false, interactive: false });
    expect(await host.send?.({ ...run, requestId: 'after', event: { type: 'ADD' } })).toEqual({
      status: 'ended',
      persisted: false,
    });
    await expect(host.resume?.(run)).rejects.toThrow(/active runs/);
  });

  test('custom queries own their cursor format, but the host still enforces a finite page', async () => {
    const definition = {
      ...counterDefinition,
      query: (_: unknown, query: { cursor?: string }) => ({ items: [query.cursor] }),
    };
    const { host } = await fixture({ definitions: { counter: definition } });
    const run = requireRun(
      await host.start?.({ projectId: 'project', machineId: 'counter', requestId: 'start' }),
    );
    const query = { ...run, name: 'count', cursor: 't:previous', limit: 1 };
    expect(await host.query?.(query)).toEqual({ items: ['t:previous'] });
    await expect(host.query?.({ ...query, limit: 0 })).rejects.toThrow(/limit/);
  });

  test('contract declarations and finite query bounds remain enforced after custom parsing', async () => {
    const definition = {
      ...counterDefinition,
      contract: { ...counterDefinition.contract, events: { ADD: {} } },
      query: () => ({ items: [1, 2] }),
    };
    const { host } = await fixture({ definitions: { counter: definition } });
    const run = requireRun(
      await host.start?.({ projectId: 'project', machineId: 'counter', requestId: 'start' }),
    );
    await expect(
      host.send?.({ ...run, requestId: 'deny', event: { type: 'DENY' } }),
    ).rejects.toThrow(/declared/);
    await expect(host.check?.({ ...run, event: { type: 'DENY' } })).rejects.toThrow(/declared/);
    await expect(host.query?.({ ...run, name: 'count', limit: 1 })).rejects.toThrow(/bound/);
    await expect(host.runs({ projectId: 'project', limit: 1, cursor: '-1' })).rejects.toThrow(
      /cursor/,
    );
  });
});
