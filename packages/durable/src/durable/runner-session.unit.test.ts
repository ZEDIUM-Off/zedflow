import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { RunnerSession } from './runner-session.ts';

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
