import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it } from 'vite-plus/test';
import { connectStreams, serveStreams } from '../src/index.ts';
import { createFakeHost, publish, snapshot, target } from './support/fake-host.ts';
import { openPair, openRaw } from './support/transport.ts';

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('ZCP peer resource and cancellation boundaries', () => {
  it('disconnects an oversized or unterminated frame and releases subscriptions', async () => {
    const fake = createFakeHost();
    const peer = openRaw(fake.host, { maxFrameBytes: 512 });
    peer.send('initialize', { protocolVersion: '1' });
    await peer.next();
    peer.input.write('x'.repeat(513));
    await peer.server.closed;
    expect(fake.state.readers.size).toBe(0);
  });

  it('limits concurrent requests on server and remote client', async () => {
    const fake = createFakeHost();
    let release: (() => void) | undefined;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host = {
      ...fake.host,
      projects: async () => {
        await wait;
        return [];
      },
    };
    const pair = await openPair(host, { maxPending: 1 });
    const first = pair.client.projects();
    await expect(pair.client.projects()).rejects.toThrow('Pending request limit');
    await pair.client.close();
    await expect(first).rejects.toThrow('closed');
    const raw = openRaw(host, { maxPending: 1 });
    raw.send('initialize', { protocolVersion: '1' });
    await raw.next();
    raw.send('projects/list', {}, 2);
    raw.send('projects/list', {}, 3);
    await raw.server.closed;
    release?.();
    await pair.server.close();
  });

  it('disconnects duplicate outstanding request ids', async () => {
    const fake = createFakeHost();
    let resolve: (() => void) | undefined;
    const wait = new Promise<void>((done) => {
      resolve = done;
    });
    const raw = openRaw({
      ...fake.host,
      read: async () => {
        await wait;
        return snapshot();
      },
    });
    raw.send('initialize', { protocolVersion: '1' });
    await raw.next();
    raw.send('run/read', target, 'same');
    raw.send('run/read', target, 'same');
    await raw.server.closed;
    resolve?.();
  });

  it('bounds subscription count and restores capacity after unsubscribe', async () => {
    const fake = createFakeHost();
    const { client, server } = await openPair(fake.host, { maxSubscriptions: 1 });
    try {
      const stop = await client.subscribe(target, () => {});
      await expect(client.subscribe(target, () => {})).rejects.toThrow('Subscription limit');
      stop();
      await client.projects();
      const stopAgain = await client.subscribe(target, () => {});
      expect(fake.state.readers.size).toBe(1);
      stopAgain();
    } finally {
      await server.close();
    }
    expect(fake.state.readers.size).toBe(0);
  });

  it('bounds server subscription count even for a non-TS peer', async () => {
    const fake = createFakeHost();
    const raw = openRaw(fake.host, { maxSubscriptions: 1 });
    try {
      raw.send('initialize', { protocolVersion: '1' });
      await raw.next();
      raw.send('run/subscribe', { ...target, subscriptionId: 'one' });
      await raw.next();
      await raw.next();
      raw.send('run/subscribe', { ...target, subscriptionId: 'two' });
      expect(await raw.next()).toMatchObject({ error: { code: -32004 } });
      raw.send('run/subscribe', { ...target, subscriptionId: 'one' });
      expect(await raw.next()).toMatchObject({ error: { code: -32004 } });
      expect(fake.state.readers.size).toBe(1);
    } finally {
      await raw.server.close();
    }
    expect(fake.state.readers.size).toBe(0);
  });

  it('disconnects a slow client without blocking a healthy client or its run', async () => {
    const fake = createFakeHost();
    const slow = openRaw(fake.host, { maxFrameBytes: 2048, maxOutputBytes: 4096 });
    const healthy = await openPair(fake.host);
    try {
      slow.send('initialize', { protocolVersion: '1' });
      await slow.next();
      slow.send('run/subscribe', { ...target, subscriptionId: 'slow' });
      await slow.next();
      await slow.next();
      slow.output.pause();
      let seen = 0;
      await healthy.client.subscribe(target, () => {
        seen += 1;
      });
      for (let index = 0; index < 100; index += 1) {
        publish(fake.state, {
          type: 'emitted',
          event: { type: 'model.delta', text: 'x'.repeat(1000) },
        });
      }
      await slow.server.closed;
      await healthy.client.projects();
      expect(seen).toBe(101);
      expect(fake.state.readers.size).toBe(1);
      expect(await healthy.client.read(target)).toMatchObject({ version: 100 });
    } finally {
      await slow.server.close();
      await healthy.server.close();
    }
  });

  it('times out a silent handshake and stalled host call without retaining pending work', async () => {
    const silentInput = new PassThrough();
    const silentOutput = new PassThrough();
    await expect(connectStreams(silentInput, silentOutput, { timeoutMs: 20 })).rejects.toThrow(
      'closed',
    );
    const fake = createFakeHost();
    const uninitialized = openRaw(fake.host, { timeoutMs: 20 });
    await uninitialized.server.closed;
    let release: (() => void) | undefined;
    const wait = new Promise<void>((done) => {
      release = done;
    });
    const pair = await openPair(
      {
        ...fake.host,
        read: async () => {
          await wait;
          return snapshot();
        },
      },
      { timeoutMs: 20 },
    );
    await expect(pair.client.read(target)).rejects.toThrow('closed');
    await pair.server.closed;
    release?.();
  });

  it('bounds blocked writable duration even below the output byte limit', async () => {
    const input = new PassThrough();
    const output = new Writable({ highWaterMark: 1, write: () => {} });
    const server = serveStreams(input, output, createFakeHost().host, { timeoutMs: 20 });
    input.write(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"1"}}\n',
    );
    await server.closed;
    expect(output.destroyed).toBe(true);
  });

  it.each([
    { type: 'snapshot', view: snapshot() },
    { type: 'snapshot', view: { ...snapshot(1), runId: 'other' } },
  ] as const)('disconnects nonmonotonic or mismatched host updates', async (update) => {
    const fake = createFakeHost();
    const pair = await openPair(fake.host);
    await pair.client.subscribe(target, () => {});
    publish(fake.state, update);
    await pair.server.closed;
    await pair.client.closed;
    expect(fake.state.readers.size).toBe(0);
  });

  it('isolates throwing consumers and ignores callbacks after disposal', async () => {
    const fake = createFakeHost();
    const first = await openPair(fake.host);
    const second = await openPair(fake.host);
    await first.client.subscribe(target, (update) => {
      if (update.type === 'emitted') {
        throw new Error('consumer failed');
      }
    });
    let siblingUpdates = 0;
    await first.client.subscribe(target, () => {
      siblingUpdates += 1;
    });
    await second.client.subscribe(target, () => {});
    publish(fake.state, { type: 'emitted', event: { type: 'tick' } });
    await first.client.projects();
    await tick();
    expect(fake.state.readers.size).toBe(2);
    expect(siblingUpdates).toBe(2);
    expect(await first.client.read(target)).toMatchObject(target);
    expect(await second.client.read(target)).toMatchObject(target);
    await first.server.close();
    await second.server.close();
  });
  it('rejects only the subscription whose initial observer throws', async () => {
    const fake = createFakeHost();
    const pair = await openPair(fake.host);
    try {
      await pair.client.subscribe(target, () => {});
      await expect(
        pair.client.subscribe(target, () => {
          throw new Error('initial observer failed');
        }),
      ).rejects.toThrow('initial observer failed');
      await pair.client.projects();
      expect(fake.state.readers.size).toBe(1);
      expect(await pair.client.read(target)).toMatchObject(target);
    } finally {
      await pair.server.close();
    }
  });
});
