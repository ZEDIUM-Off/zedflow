import { describe, expect, test, vi } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { RunnerSession } from './runner-session.ts';
import { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import type { LiveRunConnection } from './runner-contract.ts';

const deferred = () => {
  const box: { resolve: () => void } = { resolve: () => undefined };
  const promise = new Promise<void>((resolve) => {
    box.resolve = resolve;
  });
  return { ...box, promise };
};

describe('RunnerSession', () => {
  test('holds one lease during execution and releases it even when execution throws', async () => {
    const backend = new MemoryCheckpointBackend();
    const machine = createMachine({ id: 'lease', initial: 'open', states: { open: {} } });
    const session = new RunnerSession({ backend }, async () => undefined);
    await session.run('lease', { logic: machine }, async (context) => ({
      runId: 'lease',
      ...(await context.initialize(undefined)),
      status: 'waiting',
    }));
    let nextAcquired = false;
    let repaired = false;
    backend.repairEffects = async (runId) => {
      expect(runId).toBe('lease');
      expect(nextAcquired).toBe(false);
      repaired = true;
    };
    let next: Promise<void> = Promise.resolve();
    await expect(
      session.run('lease', { logic: machine }, async (context) => {
        next = backend.acquireRunLock('lease').then(async (release) => {
          nextAcquired = true;
          await release();
        });
        await Promise.resolve();
        expect(nextAcquired).toBe(false);
        await context.restore();
        expect(repaired).toBe(true);
        throw new Error('failed-session');
      }),
    ).rejects.toThrow('failed-session');
    await next;
    expect(nextAcquired).toBe(true);
  });
});

test('onLive failure ends queued requests and releases the owner lock', async () => {
  const backend = new MemoryCheckpointBackend();
  const machine = createMachine({ id: 'readyFailure', initial: 'open', states: { open: {} } });
  const session = new RunnerSession({ backend }, async () => undefined);
  const results: Promise<unknown>[] = [];
  await expect(
    session.run(
      'ready-failure',
      {
        logic: machine,
        onLive: (connection) => {
          expect(connection.getSnapshot()).toEqual({ revision: 0, phase: 'opening' });
          results.push(connection.send({ type: 'A' }, { requestId: 'a' }).completion);
          throw new Error('host setup failed');
        },
      },
      async () => {
        throw new Error('must not initialize');
      },
    ),
  ).rejects.toThrow('host setup failed');
  expect(await Promise.all(results)).toEqual([{ status: 'failed', persisted: false }]);
  expect(session.attach('ready-failure', machine)).toBeUndefined();
  const release = await backend.acquireRunLock('ready-failure');
  await release();
});

for (const fails of [false, true]) {
  test(`defers the final live phase until disposal ${fails ? 'fails' : 'succeeds'}`, async () => {
    const backend = new MemoryCheckpointBackend();
    const machine = createMachine({ id: 'disposePhase', initial: 'open', states: { open: {} } });
    const session = new RunnerSession({ backend }, async () => undefined);
    const traceSink = new JsonlTraceSink({ runId: 'dispose-phase' });
    const entered = deferred();
    const release = deferred();
    vi.spyOn(traceSink, 'flush').mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      if (fails) {
        throw new Error('dispose failed');
      }
    });
    const receipts: Promise<unknown>[] = [];
    const connections: LiveRunConnection<typeof machine>[] = [];
    const settled = vi.fn();
    const running = session.run('dispose-phase', { logic: machine, traceSink }, async (context) => {
      const current = await context.initialize(undefined);
      context.live.publish(current.snapshot, current.checkpoint);
      connections.push(context.live.attach());
      const receipt = context.live.send({ type: 'A' }, { requestId: 'pending' });
      receipts.push(receipt.completion);
      void receipt.completion.then(settled);
      return { runId: 'dispose-phase', ...current, status: 'waiting' };
    });
    const outcome = fails
      ? expect(running).rejects.toThrow('dispose failed')
      : expect(running).resolves.toMatchObject({ status: 'waiting' });
    await entered.promise;
    const connection = connections[0];
    expect(connection?.getSnapshot().phase).toBe('running');
    expect(session.attach('dispose-phase', machine)).toBeDefined();
    expect(settled).not.toHaveBeenCalled();
    release.resolve();
    await outcome;
    expect(connection?.getSnapshot().phase).toBe(fails ? 'failed' : 'waiting');
    expect(await Promise.all(receipts)).toEqual([
      { status: fails ? 'failed' : 'ended', persisted: false },
    ]);
    expect(session.attach('dispose-phase', machine)).toBeUndefined();
    const unlock = await backend.acquireRunLock('dispose-phase');
    await unlock();
  });
}
