import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { createDurable } from 'xstate/durable';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { RunIndex } from '../trace/run-index.ts';
import { HostDurableAdapter } from './adapter.ts';
import { DurableRunStore, toRunIdentity } from './run-store.ts';

const makeMachine = (id: string, version?: string) =>
  createMachine({
    id,
    ...(version !== undefined ? { version } : {}),
    initial: 'idle',
    states: {
      idle: { on: { FINISH: { target: 'done' } } },
      done: { type: 'final' },
    },
  });

describe('DurableRunStore', () => {
  test('saves checkpoints, updates run index counts, and loads matching identity', async () => {
    let clock = 1_700_000_000_000;
    const store = new DurableRunStore({
      backend: new MemoryCheckpointBackend(),
      index: new RunIndex(),
      now: () => clock,
    });
    const machine = makeMachine('orders', '1.0.0');
    const adapter = new HostDurableAdapter({ runId: 'order-1', liveTimers: false });
    const durable = createDurable(machine, adapter);
    const identity = toRunIdentity('order-1', durable, 'parent-1');

    const [snapshot, effects] = durable.initialTransition();
    await durable.executeEffects(effects);
    const saved = await store.saveCheckpoint(identity, durable, snapshot);
    expect(saved.nextTransitionIndex).toBe(1);

    clock += 5000;
    await store.markStatus(identity, 'waiting');

    const indexEntry = await store.index.get('order-1');
    expect(indexEntry).toMatchObject({
      runId: 'order-1',
      machineId: 'orders',
      machineVersion: '1.0.0',
      parentRunId: 'parent-1',
      status: 'waiting',
      checkpointCount: 1,
    });

    const loaded = await store.loadCheckpoint(identity);
    expect(loaded.nextTransitionIndex).toBe(1);
  });

  test('rejects missing checkpoints and machineId or machineVersion mismatches', async () => {
    const store = new DurableRunStore({
      backend: new MemoryCheckpointBackend(),
      index: new RunIndex(),
    });
    const v1 = makeMachine('billing', '1.0');
    const v2 = makeMachine('billing', '2.0');
    const other = makeMachine('other', '1.0');

    const durableV1 = createDurable(
      v1,
      new HostDurableAdapter({ runId: 'run-v1', liveTimers: false }),
    );
    const [snapshot, effects] = durableV1.initialTransition();
    await durableV1.executeEffects(effects);
    await store.saveCheckpoint(toRunIdentity('run-v1', durableV1), durableV1, snapshot);

    const durableV2 = createDurable(
      v2,
      new HostDurableAdapter({ runId: 'run-v1', liveTimers: false }),
    );
    const durableOther = createDurable(
      other,
      new HostDurableAdapter({ runId: 'run-v1', liveTimers: false }),
    );

    await expect(store.loadCheckpoint(toRunIdentity('missing', durableV1))).rejects.toThrow(
      /No checkpoint found/,
    );
    await expect(store.loadCheckpoint(toRunIdentity('run-v1', durableV2))).rejects.toThrow(
      /machineVersion/,
    );
    await expect(store.loadCheckpoint(toRunIdentity('run-v1', durableOther))).rejects.toThrow(
      /machineId/,
    );
  });
});
