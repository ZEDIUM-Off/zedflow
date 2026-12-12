import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DurableRunner, openFsBackend } from '@zf/durable';
import { defineStore } from '@zf/kit';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { setup, types } from 'xstate';

const directories: string[] = [];
const directory = async () => {
  const dir = await mkdtemp(join(process.cwd(), '.artifacts/store-workflow-'));
  directories.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const createOwner = (seed: Readonly<{ count: number }>, stats: { initialized: number }) => {
  const counter = defineStore({
    context: (input: Partial<typeof seed> = {}) => {
      stats.initialized += 1;
      return { ...seed, ...input };
    },
    on: {
      add: (context: typeof seed, event: { by: number }) => ({ count: context.count + event.by }),
    },
  });
  return setup({
    actors: { counter },
    schemas: {
      input: types<Partial<typeof seed>>(),
      context: types<{ seed: Partial<typeof seed> }>(),
      events: { ADD: types<{ by: number }>() },
    },
  }).createMachine({
    id: 'store-owner',
    context: ({ input }) => ({ seed: input }),
    initial: 'open',
    states: {
      open: {
        invoke: {
          id: 'counter',
          src: 'counter',
          input: ({ context }) => context.seed,
        },
        on: {
          ADD: ({ event }, enq) => {
            enq.sendTo('counter', { type: 'add', by: event.by });
          },
        },
      },
    },
  });
};

describe('defineStore durable owner workflows', () => {
  test('checkpoints embedded store state on disk and restores it without reseeding', async () => {
    const runsDir = await directory();
    const stats = { initialized: 0 };
    const seed = Object.freeze({ count: 10 });
    const owner = createOwner(seed, stats);
    const first = await DurableRunner.open(openFsBackend(runsDir));
    const started = await first.start({ runId: 'owner', logic: owner, input: { count: 2 } });
    expect(started.status).toBe('waiting');
    expect(started.snapshot.children.counter?.getSnapshot().context.count).toBe(2);
    const updated = await first.send(started.runId, owner, { type: 'ADD', by: 5 });
    expect(updated.snapshot.children.counter?.getSnapshot().context.count).toBe(7);
    const checkpoint: unknown = JSON.parse(
      await readFile(join(runsDir, 'owner/checkpoint.json'), 'utf8'),
    );
    expect(checkpoint).toMatchObject({
      checkpoint: {
        snapshot: {
          children: { counter: { src: 'counter', snapshot: { context: { count: 7 } } } },
        },
      },
    });
    expect(await first.backend.list()).toEqual(['owner']);
    const next = await DurableRunner.open(openFsBackend(runsDir));
    const changedDefinition = createOwner(Object.freeze({ count: 999 }), stats);
    const resumed = await next.resume('owner', changedDefinition);
    expect(resumed.snapshot.children.counter?.getSnapshot().context.count).toBe(7);
    const continued = await next.send('owner', changedDefinition, { type: 'ADD', by: 3 });
    expect(continued.snapshot.children.counter?.getSnapshot().context.count).toBe(10);
    expect(stats.initialized).toBe(1);
    expect(seed).toEqual({ count: 10 });
  });

  test('keeps owner runs isolated with configured defaults and invocation overrides', async () => {
    const runsDir = await directory();
    const stats = { initialized: 0 };
    const owner = createOwner(Object.freeze({ count: 20 }), stats);
    const runner = await DurableRunner.open(openFsBackend(runsDir));
    const first = await runner.start({ runId: 'first', logic: owner, input: {} });
    const second = await runner.start({ runId: 'second', logic: owner, input: { count: 4 } });
    expect(first.snapshot.children.counter?.getSnapshot().context.count).toBe(20);
    expect(second.snapshot.children.counter?.getSnapshot().context.count).toBe(4);
    await runner.send('first', owner, { type: 'ADD', by: 8 });
    const restarted = await DurableRunner.open(openFsBackend(runsDir));
    expect(
      (await restarted.resume('first', owner)).snapshot.children.counter?.getSnapshot().context
        .count,
    ).toBe(28);
    expect(
      (await restarted.resume('second', owner)).snapshot.children.counter?.getSnapshot().context
        .count,
    ).toBe(4);
    expect(stats.initialized).toBe(2);
    expect((await restarted.backend.load('first'))?.checkpoint.snapshot).toMatchObject({
      children: { counter: { snapshot: { context: { count: 28 } } } },
    });
    expect((await restarted.backend.load('second'))?.checkpoint.snapshot).toMatchObject({
      children: { counter: { snapshot: { context: { count: 4 } } } },
    });
  });
});
