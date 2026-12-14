import { describe, expect, it } from 'vite-plus/test';
import type { RunUpdate, ZedflowClient } from '@zf/client';
import { connectRun } from '@zf/client';
import { createFakeHost, publish, snapshot, target } from './support/fake-host.ts';
import { openPair, openRaw } from './support/transport.ts';

const initialize = { protocolVersion: '0.2.0' };

describe('ZCP public stream client and scoped host', () => {
  it('negotiates and calls every public operation without exposing host internals', async () => {
    const { host, state } = createFakeHost();
    const { client, server } = await openPair(host);
    try {
      expect(await client.roots()).toEqual([{ id: 'root', name: 'Scoped fake' }]);
      expect(await client.machines({ rootId: 'root' })).toEqual([{ id: 'counter' }]);
      expect((await client.runs({ rootId: 'root', limit: 1 })).items).toHaveLength(1);
      expect(await client.read(target)).toEqual(snapshot());
      expect(await client.check?.({ ...target, event: { type: 'ADD' } })).toEqual({
        status: 'accepted',
      });
      expect(await client.query?.({ ...target, limit: 1, name: 'count' })).toEqual({ items: [0] });
      expect(
        await client.start?.({ rootId: 'root', machineId: 'counter', requestId: 'start-1' }),
      ).toMatchObject(target);
      expect(await client.resume?.(target)).toMatchObject(target);
      expect(
        await client.send?.({ ...target, requestId: 'send-1', event: { type: 'ADD' } }),
      ).toEqual({ status: 'applied', persisted: true });
      expect(state.calls).toEqual(['read', 'start', 'resume', 'send-1']);
      await expect(client.read({ ...target, rootId: '/private/path' })).rejects.toThrow(
        'Host operation failed',
      );
      expect(state.calls).toHaveLength(4);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('keeps absent optional capabilities absent', async () => {
    const { client, server } = await openPair(createFakeHost(false).host);
    try {
      for (const name of ['query', 'check', 'send', 'start', 'resume'] as const) {
        expect(client[name]).toBeUndefined();
      }
      expect(await client.roots()).toHaveLength(1);
    } finally {
      await server.close();
      await client.closed;
    }
  });

  it('delivers initial snapshots before subscribe resolves and ordered projected updates', async () => {
    const { host, state } = createFakeHost();
    const { client, server } = await openPair(host);
    const updates: RunUpdate[] = [];
    try {
      const stop = await client.subscribe(target, (update) => updates.push(update));
      expect(updates).toEqual([{ type: 'snapshot', view: snapshot() }]);
      publish(state);
      publish(state, { type: 'emitted', event: { type: 'model.delta', text: 'hello' } });
      publish(state, { type: 'activity', event: { type: 'working' } });
      await client.roots();
      expect(updates.map((update) => update.type)).toEqual([
        'snapshot',
        'snapshot',
        'emitted',
        'activity',
      ]);
      stop();
      stop();
      await client.roots();
      expect(state.readers.size).toBe(0);
      const length = updates.length;
      publish(state);
      expect(updates).toHaveLength(length);
      expect(state.calls).not.toContain('STOP');
    } finally {
      await server.close();
      await client.close();
    }
  });

  it('works with connectRun and releases observers on lost peers, not executions', async () => {
    const { host, state } = createFakeHost();
    const { client, server } = await openPair(host);
    const run = await connectRun(client, target);
    expect(run.view.get()).toEqual(snapshot());
    expect(state.readers.size).toBe(1);
    await client.close();
    await server.closed;
    expect(state.readers.size).toBe(0);
    expect(state.calls).toEqual(['subscribe']);
    run.disconnect();
  });

  it('isolates observers and clients and disconnects on host gaps for explicit resubscription', async () => {
    const { host, state } = createFakeHost();
    const first = await openPair(host);
    const second = await openPair(host);
    const seen: RunUpdate[] = [];
    await first.client.subscribe(target, () => {});
    await second.client.subscribe(target, (update) => seen.push(update));
    await first.client.close();
    await first.server.closed;
    expect(state.readers.size).toBe(1);
    publish(state);
    await second.client.roots();
    expect(seen).toHaveLength(2);
    publish(state, { type: 'gap', dropped: 2 });
    await second.client.closed;
    await second.server.closed;
    expect(seen.at(-1)).toEqual({ type: 'gap', dropped: 1 });
    expect(state.readers.size).toBe(0);
    const recovered = await openPair(host);
    const run = await connectRun(recovered.client, target);
    expect(run.view.get().version).toBe(state.version);
    run.disconnect();
    await recovered.server.close();
  });

  it('cleans up a subscription that resolves after cancellation', async () => {
    const fake = createFakeHost();
    let release: (() => void) | undefined;
    let stopped = 0;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host: ZedflowClient = {
      ...fake.host,
      subscribe: async (_target, receive) => {
        receive({ type: 'snapshot', view: snapshot() });
        await waiting;
        return () => {
          stopped += 1;
        };
      },
    };
    const { client, server } = await openPair(host);
    const pending = client.subscribe(target, () => {});
    const rejected = expect(pending).rejects.toThrow('closed');
    await client.close();
    release?.();
    await rejected;
    await server.closed;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(stopped).toBe(1);
  });
});

describe('ZCP request validation and safe errors', () => {
  it('requires version 0.2.0 negotiation and rejects v1 before invoking the host', async () => {
    const { host, state } = createFakeHost();
    const peer = openRaw(host);
    try {
      peer.send('run/read', target);
      expect(await peer.next()).toMatchObject({ id: 1, error: { code: -32002 } });
      peer.send('initialize', { protocolVersion: '1' });
      expect(await peer.next()).toMatchObject({ error: { code: -32602 } });
      peer.send('initialize', { protocolVersion: '999' });
      expect(await peer.next()).toMatchObject({ error: { code: -32602 } });
      peer.send('initialize', initialize, 'hello');
      expect(await peer.next()).toMatchObject({
        id: 'hello',
        result: { protocolVersion: '0.2.0' },
      });
      peer.send('initialize', initialize);
      expect(await peer.next()).toMatchObject({ error: { code: -32600 } });
      expect(state.calls).toEqual([]);
    } finally {
      await peer.server.close();
    }
  });

  it.each([
    ['projects/list', {}, -32601],
    ['machines/list', { projectId: 'root' }, -32602],
    ['runs/list', { projectId: 'root', limit: 1 }, -32602],
    ['run/read', { projectId: 'root', runId: 'run' }, -32602],
    ['run/subscribe', { projectId: 'root', runId: 'run', subscriptionId: 'sub' }, -32602],
    ['run/read', { ...target, path: '/private' }, -32602],
    ['run/send', { ...target, event: { type: 'ADD' } }, -32602],
    ['run/send', { ...target, requestId: 'x', event: { text: 'bad' } }, -32602],
    ['run/query', { ...target, name: 'count', limit: 1001 }, -32602],
    ['runs/list', { rootId: 'root', limit: 0 }, -32602],
    [
      'run/start',
      { rootId: 'root', machineId: 'counter', requestId: 'x', code: 'process.exit()' },
      -32602,
    ],
    ['__proto__', {}, -32601],
    ['constructor', {}, -32601],
    ['eval', { code: '1+1' }, -32601],
  ])('rejects %s invalid params without executing', async (method, params, code) => {
    const { host, state } = createFakeHost();
    const peer = openRaw(host);
    try {
      peer.send('initialize', initialize);
      await peer.next();
      peer.send(method, params);
      expect(await peer.next()).toMatchObject({ error: { code } });
      expect(state.calls).toEqual([]);
    } finally {
      await peer.server.close();
    }
  });

  it('rejects batches, client notifications, malformed JSON and invalid envelopes safely', async () => {
    const { host, state } = createFakeHost();
    const peer = openRaw(host);
    try {
      for (const frame of [
        '[]',
        '{"jsonrpc":"1.0","id":1,"method":"run/start"}',
        '{"jsonrpc":"2.0","method":"run/start","params":{}}',
      ]) {
        peer.input.write(`${frame}\n`);
        expect(await peer.next()).toMatchObject({ id: null, error: { code: -32600 } });
      }
      peer.input.write('{nope}\n');
      expect(await peer.next()).toMatchObject({ error: { code: -32700 } });
      expect(state.calls).toEqual([]);
    } finally {
      await peer.server.close();
    }
  });

  it('retains host event validation and hides host exception details', async () => {
    const { client, server } = await openPair(createFakeHost().host);
    try {
      await expect(
        client.send?.({ ...target, requestId: 'x', event: { type: 'ADD', code: 'bad' } }),
      ).rejects.toThrow('Host operation failed');
      await expect(client.query?.({ ...target, name: 'eval', limit: 1 })).rejects.toThrow(
        'Host operation failed',
      );
      await expect(client.read({ ...target, rootId: 'forbidden' })).rejects.not.toThrow('/private');
    } finally {
      await server.close();
    }
  });

  it('rejects invalid projected DTOs and missing initial snapshots', async () => {
    const fake = createFakeHost(false);
    const wrong = await openPair({
      ...fake.host,
      read: async () => ({ ...snapshot(), rootId: 'other' }),
    });
    await expect(wrong.client.read(target)).rejects.toThrow('Host operation failed');
    await wrong.server.close();
    const missing = await openPair({ ...fake.host, subscribe: async () => () => {} });
    await expect(missing.client.subscribe(target, () => {})).rejects.toThrow(
      'Host operation failed',
    );
    await missing.server.close();
  });
});
