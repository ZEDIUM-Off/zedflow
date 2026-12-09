import { describe, expect, test, vi } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { createDurable } from 'xstate/durable';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { RunIndex } from '../trace/run-index.ts';
import { HostDurableAdapter } from './adapter.ts';
import { RunCheckpointWriter } from './run-checkpoint-writer.ts';
import { DurableRunStore, toRunIdentity } from './run-store.ts';

describe('RunCheckpointWriter', () => {
  test('saves before effects and saves dirty timer deadlines without serializing checkpoints for comparison', async () => {
    const backend = new MemoryCheckpointBackend();
    const machine = createMachine({
      id: 'timer',
      initial: 'open',
      states: { open: { after: { 50: { target: 'done' } } }, done: { type: 'final' } },
    });
    const adapter = new HostDurableAdapter({ runId: 'writer', liveTimers: false, now: () => 10 });
    const durable = createDurable(machine, adapter);
    const store = new DurableRunStore({ backend, index: new RunIndex() });
    const writer = new RunCheckpointWriter(
      toRunIdentity('writer', durable),
      durable,
      adapter,
      store,
    );
    const [snapshot, effects] = durable.initialTransition();
    const serialize = vi.spyOn(JSON, 'stringify');
    try {
      const checkpoint = await writer.execute(snapshot, effects);
      expect(
        serialize.mock.calls.filter(
          ([value]) =>
            typeof value === 'object' && value !== null && 'nextTransitionIndex' in value,
        ),
      ).toHaveLength(0);
      expect(
        serialize.mock.calls.filter(
          ([value]) => typeof value === 'object' && value !== null && 'checkpoint' in value,
        ),
      ).toHaveLength(2);
      expect(checkpoint.snapshot).toMatchObject({ timers: [{ scheduledAt: 10 }] });
      expect((await backend.load('writer'))?.checkpoint).toEqual(checkpoint);
    } finally {
      serialize.mockRestore();
    }
  });
});
