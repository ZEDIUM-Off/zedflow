import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { RunnerSession } from './runner-session.ts';
import { RunDriver, assertActiveRun } from './run-driver.ts';

describe('RunDriver', () => {
  test('parks active snapshots, completes terminal snapshots, and rejects terminal external sends', async () => {
    const backend = new MemoryCheckpointBackend();
    const machine = createMachine({
      id: 'driver',
      initial: 'open',
      states: { open: { on: { DONE: { target: 'done' } } }, done: { type: 'final' } },
    });
    const session = new RunnerSession({ backend }, async () => undefined);
    const driver = new RunDriver(session.store, Date.now);
    const result = await session.run('driver', { logic: machine }, async (context) => {
      const initial = await context.initialize(undefined);
      expect((await driver.drive(context, initial)).status).toBe('waiting');
      assertActiveRun('driver', initial.snapshot);
      return driver.drive(context, await context.applyEvent(initial.snapshot, { type: 'DONE' }));
    });
    expect(result.status).toBe('done');
    expect(() => assertActiveRun('driver', result.snapshot)).toThrow(/non-active/);
  });
});
