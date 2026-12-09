import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createAsyncLogic, createMachine, setup, types, type SnapshotFrom } from 'xstate';
import { type CheckpointBackend, DurableRunner, RunIndex, openFsBackend } from '../../src/index.ts';

const directories: string[] = [];
const directory = async () => {
  const dir = await mkdtemp(join(process.cwd(), '.artifacts/native-child-'));
  directories.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const usage = { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.1 };
const leaf = createMachine({
  id: 'leaf',
  context: { usage },
  initial: 'done',
  states: { done: { type: 'final', output: 9 } },
});
const middle = setup({ actors: { leaf } }).createMachine({
  id: 'middle',
  context: { usage },
  initial: 'open',
  states: {
    open: { invoke: { id: 'leaf', src: 'leaf', onDone: { target: 'done' } } },
    done: { type: 'final' },
  },
});
const root = setup({ actors: { middle } }).createMachine({
  id: 'root',
  context: { usage },
  initial: 'open',
  states: {
    open: { invoke: { id: 'middle', src: 'middle', onDone: { target: 'done' } } },
    done: { type: 'final' },
  },
});

const seedChild = setup({
  schemas: { input: types<{ seed: number }>(), context: types<{ seed: number }>() },
}).createMachine({
  id: 'seedChild',
  context: ({ input }) => input,
  initial: 'done',
  states: { done: { type: 'final', output: ({ context }) => context.seed } },
});
const seedParent = setup({
  actors: { child: seedChild },
  schemas: { context: types<{ seed: number }>() },
}).createMachine({
  id: 'seedParent',
  context: { seed: 0 },
  initial: 'open',
  states: {
    open: {
      invoke: {
        id: 'child',
        src: 'child',
        input: { seed: 77 },
        onDone: ({ event }) => ({ target: 'done', context: { seed: event.output } }),
      },
    },
    done: { type: 'final' },
  },
});

const createMixedChild = (counts: { childEffects: number }) =>
  setup({
    actors: {
      commit: createAsyncLogic({
        run: async () => {
          counts.childEffects += 1;
          return 1;
        },
      }),
    },
  }).createMachine({
    id: 'committingChild',
    initial: 'compute',
    states: {
      compute: { invoke: { src: 'commit', onDone: { target: 'ready' } } },
      ready: { on: { FINISH: { target: 'done' } } },
      done: { type: 'final' },
    },
  });

const createMixedParent = (
  counts: { childEffects: number; siblingEffects: number },
  controller: AbortController,
) => {
  const child = createMixedChild(counts);
  const sibling = createAsyncLogic({
    run: async () => {
      counts.siblingEffects += 1;
      return counts.siblingEffects === 1 ? new Promise<number>(() => undefined) : 1;
    },
  });
  return setup({ actors: { child, sibling } }).createMachine({
    id: 'mixed',
    initial: 'open',
    states: {
      open: {
        invoke: [
          {
            id: 'child',
            src: 'child',
            onSnapshot: ({ event }, enq) => {
              if ((event.snapshot as SnapshotFrom<typeof child>).value === 'ready') {
                enq(() => {
                  setTimeout(() => controller.abort(), 5);
                });
              }
            },
            onDone: { target: 'done' },
          },
          { id: 'sibling', src: 'sibling' },
        ],
        on: {
          FINISH: (_args, enq) => {
            enq.sendTo('child', { type: 'FINISH' });
          },
        },
      },
      done: { type: 'final' },
    },
  });
};

describe('native child machines on disk', () => {
  test('runs nested native machines in independent directories with traces, metadata and recursive usage', async () => {
    const backend = openFsBackend(await directory());
    const runner = new DurableRunner({ backend });
    expect((await runner.start({ runId: 'tree', logic: root })).status).toBe('done');
    const ids = await backend.list();
    expect(ids).toHaveLength(3);
    for (const id of ids) {
      expect(await readFile(backend.layout.checkpointFile(id), 'utf8')).toContain('snapshot');
      expect(await readFile(backend.layout.effectsFile(id), 'utf8')).toBeDefined();
      expect(await readFile(backend.layout.metaFile(id), 'utf8')).toContain('selfUsage');
      expect(await readFile(backend.layout.traceFile(id), 'utf8')).toContain(`"runId":"${id}"`);
    }
    const index = new RunIndex({ runsDir: backend.layout.runsDir });
    expect(await index.aggregateTreeUsage('tree')).toEqual({
      selfUsage: usage,
      childrenUsage: { inputTokens: 4, outputTokens: 6, totalTokens: 10, costUsd: 0.2 },
      totalUsage: {
        inputTokens: 6,
        outputTokens: 9,
        totalTokens: 15,
        costUsd: 0.30000000000000004,
      },
    });
    expect(await index.childrenOf('tree')).toHaveLength(1);
  });

  test('recovers original child input after a crash between parent save and child initialization', async () => {
    const backend = openFsBackend(await directory());
    const crashBackend: CheckpointBackend = {
      kind: 'fs',
      repairEffects: (id) => backend.repairEffects(id),
      loadEffects: (id) => backend.loadEffects(id),
      appendEffectEvent: (id, event) => backend.appendEffectEvent(id, event),
      admitRequest: (key, record) => backend.admitRequest(key, record),
      load: (id) => backend.load(id),
      list: () => backend.list(),
      delete: (id) => backend.delete(id),
      acquireRunLock: (id) => backend.acquireRunLock(id),
      save: async (record) => {
        await backend.save(record);
        throw new Error('crash-before-child');
      },
    };
    await expect(
      new DurableRunner({ backend: crashBackend, layout: backend.layout }).start({
        runId: 'seed',
        logic: seedParent,
      }),
    ).rejects.toThrow('crash-before-child');
    expect(await backend.list()).toEqual(['seed']);
    const saved = await backend.load('seed');
    expect(saved?.checkpoint).toMatchObject({
      hostedChildren: { child: { input: { seed: 77 } } },
      snapshot: { children: { child: { remote: true, src: 'child' } } },
    });
    const result = await new DurableRunner({ backend }).resume('seed', seedParent);
    expect(result.status).toBe('done');
    expect(result.snapshot.context.seed).toBe(77);
    expect(await backend.list()).toHaveLength(2);
  });

  test('restores a hosted machine alongside an embedded async sibling without replaying committed child work', async () => {
    const backend = openFsBackend(await directory());
    const controller = new AbortController();
    const counts = { childEffects: 0, siblingEffects: 0 };
    const parent = createMixedParent(counts, controller);
    const first = await new DurableRunner({
      backend,
      resolveEffectPolicy: () => ({ policy: 'safe' }),
    }).start({ runId: 'mixed', logic: parent, signal: controller.signal });
    expect(first.status).toBe('stopped');
    const saved = await backend.load('mixed');
    expect(saved?.checkpoint.snapshot).toMatchObject({
      children: { child: { remote: true }, sibling: { snapshot: { status: 'active' } } },
    });
    const result = await new DurableRunner({
      backend,
      resolveEffectPolicy: () => ({ policy: 'safe' }),
    }).send('mixed', parent, { type: 'FINISH' });
    expect(result.status).toBe('done');
    expect(counts.childEffects).toBe(1);
    expect(counts.siblingEffects).toBe(2);
    expect(await backend.list()).toHaveLength(2);
  });
});
