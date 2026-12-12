import { describe, expect, it } from 'vite-plus/test';
import type { RunUpdate } from '@zf/client';
import { createFakeHost, publish, snapshot, target } from './support/fake-host.ts';
import { openPair, openRaw } from './support/transport.ts';

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const oversized = () => ({ ...snapshot(), data: { text: 'é'.repeat(512) } });

describe('bounded host results', () => {
  it('returns -32003 for an oversized read without losing the connection or existing observer', async () => {
    const fake = createFakeHost();
    const raw = openRaw({ ...fake.host, read: async () => oversized() }, { maxFrameBytes: 512 });
    try {
      raw.send('initialize', { protocolVersion: '1' });
      await raw.next();
      raw.send('run/subscribe', { ...target, subscriptionId: 'live' });
      expect(await raw.next()).toMatchObject({ method: 'run/update' });
      await raw.next();
      raw.send('run/read', target, 2);
      expect(await raw.next()).toEqual({
        jsonrpc: '2.0',
        id: 2,
        error: { code: -32003, message: 'Result too large' },
      });
      raw.send('projects/list', {}, 3);
      expect(await raw.next()).toMatchObject({ id: 3, result: [{ id: 'project' }] });
      publish(fake.state);
      expect(await raw.next()).toMatchObject({ method: 'run/update', params: { sequence: 2 } });
      expect(fake.state.readers.size).toBe(1);
    } finally {
      await raw.server.close();
    }
  });

  it('rejects only an oversized initial snapshot and disposes its late-resolving observer', async () => {
    const fake = createFakeHost();
    let large = false;
    const pair = await openPair(
      {
        ...fake.host,
        subscribe: async (value, receive) => {
          const initialTooLarge = large;
          const stop = await fake.host.subscribe(value, (update: RunUpdate) => {
            receive(initialTooLarge ? { type: 'snapshot', view: oversized() } : update);
          });
          await tick();
          return stop;
        },
      },
      { maxFrameBytes: 512, maxSubscriptions: 2 },
    );
    try {
      let seen = 0;
      await pair.client.subscribe(target, () => {
        seen += 1;
      });
      large = true;
      await expect(pair.client.subscribe(target, () => {})).rejects.toMatchObject({ code: -32003 });
      expect(fake.state.readers.size).toBe(1);
      expect(await pair.client.read(target)).toEqual(snapshot());
      publish(fake.state);
      await pair.client.projects();
      expect(seen).toBe(2);
      large = false;
      const stop = await pair.client.subscribe(target, () => {});
      expect(fake.state.readers.size).toBe(2);
      stop();
      await pair.client.projects();
      expect(fake.state.readers.size).toBe(1);
    } finally {
      await pair.server.close();
    }
    expect(fake.state.readers.size).toBe(0);
  });

  it('does not remove a replacement subscription when an oversized initial attempt settles late', async () => {
    const fake = createFakeHost();
    let calls = 0;
    let release: (() => void) | undefined;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const raw = openRaw(
      {
        ...fake.host,
        subscribe: async (value, receive) => {
          const first = ++calls === 1;
          const stop = await fake.host.subscribe(value, (update) => {
            receive(first ? { type: 'snapshot', view: oversized() } : update);
          });
          if (first) {
            await wait;
          }
          return stop;
        },
      },
      { maxFrameBytes: 512, maxPending: 2, maxSubscriptions: 1 },
    );
    try {
      raw.send('initialize', { protocolVersion: '1' });
      await raw.next();
      raw.send('run/subscribe', { ...target, subscriptionId: 'reused' }, 2);
      raw.send('run/subscribe', { ...target, subscriptionId: 'reused' }, 3);
      expect(await raw.next()).toMatchObject({ method: 'run/update', params: { sequence: 1 } });
      expect(await raw.next()).toMatchObject({ id: 3, result: { subscriptionId: 'reused' } });
      release?.();
      expect(await raw.next()).toMatchObject({ id: 2, error: { code: -32003 } });
      expect(fake.state.readers.size).toBe(1);
      publish(fake.state);
      expect(await raw.next()).toMatchObject({ method: 'run/update', params: { sequence: 2 } });
    } finally {
      release?.();
      await raw.server.close();
    }
  });

  it('still disconnects on an oversized update after the initial snapshot', async () => {
    const fake = createFakeHost();
    const pair = await openPair(fake.host, { maxFrameBytes: 512 });
    await pair.client.subscribe(target, () => {});
    publish(fake.state, { type: 'snapshot', view: { ...oversized(), version: 1 } });
    await pair.server.closed;
    await pair.client.closed;
    expect(fake.state.readers.size).toBe(0);
  });

  it('round-trips host projections built from null-prototype JSON dictionaries', async () => {
    const fake = createFakeHost();
    const data = Object.assign(Object.create(null) as Record<string, number>, { count: 7 });
    const view = Object.assign(Object.create(null) as ReturnType<typeof snapshot>, {
      ...snapshot(),
      data,
    });
    const pair = await openPair({ ...fake.host, read: async () => view });
    try {
      expect(await pair.client.read(target)).toEqual({ ...snapshot(), data: { count: 7 } });
      expect(await pair.client.projects()).toHaveLength(1);
    } finally {
      await pair.server.close();
    }
  });
});
