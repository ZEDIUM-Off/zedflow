import { describe, expect, it } from 'vite-plus/test';
import { connectUnix, listenUnix } from '../src/index.ts';
import { createFakeHost, publish, snapshot, target } from './support/fake-host.ts';
import { socketDirectory } from './support/socket-directory.ts';

const stalledListener = async () => {
  const directory = await socketDirectory();
  const fake = createFakeHost();
  let entered = 0;
  let release: (() => void) | undefined;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const listener = await listenUnix(
    directory.path,
    {
      ...fake.host,
      read: async () => {
        entered += 1;
        await wait;
        return snapshot();
      },
    },
    { maxPending: 2 },
  );
  return { directory, fake, listener, entered: () => entered, release: () => release?.() };
};

describe('shared host budget peer isolation', () => {
  it('retains capacity for a pending subscription after disconnect until its disposer arrives', async () => {
    const directory = await socketDirectory();
    const fake = createFakeHost();
    let release: (() => void) | undefined;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const listener = await listenUnix(
      directory.path,
      {
        ...fake.host,
        subscribe: async (value, receive) => {
          const stop = await fake.host.subscribe(value, receive);
          await wait;
          return stop;
        },
      },
      { maxPending: 1 },
    );
    try {
      const first = await connectUnix(directory.path);
      const pending = Promise.allSettled([first.subscribe(target, () => {})]);
      await expect.poll(() => fake.state.readers.size).toBe(1);
      await first.close();
      expect((await pending)[0]).toMatchObject({ status: 'rejected' });
      const second = await connectUnix(directory.path);
      await expect(second.projects()).rejects.toMatchObject({ code: -32005 });
      expect(fake.state.readers.size).toBe(1);
      release?.();
      await expect.poll(() => fake.state.readers.size).toBe(0);
      expect(await second.projects()).toHaveLength(1);
      await second.close();
    } finally {
      release?.();
      await listener.close();
      await directory.cleanup();
    }
  });

  it('keeps an existing subscription and unsubscribe alive while another peer fills the budget', async () => {
    const fixture = await stalledListener();
    const { directory, fake, listener } = fixture;
    try {
      const reader = await connectUnix(directory.path);
      const seen: number[] = [];
      const stop = await reader.subscribe(target, (update) => {
        if (update.type === 'snapshot') {
          seen.push(update.view.version);
        }
      });
      const aggressor = await connectUnix(directory.path);
      const pending = Promise.allSettled([aggressor.read(target), aggressor.read(target)]);
      await expect.poll(fixture.entered).toBe(2);
      await expect(reader.projects()).rejects.toMatchObject({ code: -32005 });
      publish(fake.state);
      await expect.poll(() => seen).toEqual([0, 1]);
      stop();
      await expect.poll(() => fake.state.readers.size).toBe(0);
      await expect(reader.projects()).rejects.toMatchObject({ code: -32005 });
      const newcomer = await connectUnix(directory.path);
      await expect(newcomer.projects()).rejects.toMatchObject({ code: -32005 });
      await aggressor.close();
      expect((await pending).every((result) => result.status === 'rejected')).toBe(true);
      await expect(newcomer.projects()).rejects.toMatchObject({ code: -32005 });
      fixture.release();
      await expect.poll(async () => reader.projects()).toHaveLength(1);
      expect(await newcomer.projects()).toHaveLength(1);
      await reader.close();
      await newcomer.close();
    } finally {
      fixture.release();
      await listener.close();
      await directory.cleanup();
    }
  });
});
