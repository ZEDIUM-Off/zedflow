import { describe, expect, test } from 'vite-plus/test';
import type { AnyActor } from 'xstate';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { DurableEffectInterruptedError, DurableEffectJournal } from './effect-journal.ts';

interface EmittingActor extends AnyActor {
  readonly emitChunk: (chunk: string) => void;
}

const makeEmittingActor = (address: string): EmittingActor => {
  const listeners = new Set<(event: unknown) => void>();
  return {
    address,
    getSnapshot: () => ({ status: 'active', input: { cmd: 'ls' } }),
    on: (_type: string, fn: (event: unknown) => void) => {
      listeners.add(fn);
      return {
        unsubscribe: () => {
          listeners.delete(fn);
        },
      };
    },
    emitChunk: (chunk: string) => {
      for (const fn of listeners) {
        fn({ type: 'tool.output', chunk });
      }
    },
  } as unknown as EmittingActor;
};

const inFlightEntry = (
  key: string,
  recordedPolicy: 'safe' | 'unsafe',
  partialOutput: string,
  attempts = 1,
) => ({
  key,
  status: 'in_flight' as const,
  recordedPolicy,
  attempts,
  partialOutput,
  updatedAt: '2026-11-27T00:00:00.000Z',
});

describe('DurableEffectJournal', () => {
  test('persists in_flight before exec, captures partialOutput, commits, and replays cached output', async () => {
    const backend = new MemoryCheckpointBackend();
    const journal = new DurableEffectJournal({ runId: 'run-1', backend });
    const actor = makeEmittingActor('wf/tool:0');
    let runs = 0;

    const output = await journal.runLogic('k1', actor, async () => {
      runs += 1;
      const savedBeforeCommit = await backend.loadEffects('run-1');
      expect(savedBeforeCommit?.entries['k1']?.status).toBe('in_flight');
      actor.emitChunk('part-1|');
      actor.emitChunk('part-2');
      return 'final-result';
    });

    expect(output).toBe('final-result');
    expect(runs).toBe(1);
    const persisted = await backend.loadEffects('run-1');
    expect(persisted?.entries['k1']?.status).toBe('committed');
    expect(persisted?.entries['k1']?.partialOutput).toBe('part-1|part-2');

    const reloaded = new DurableEffectJournal({ runId: 'run-1', backend });
    await reloaded.load();
    const cached = await reloaded.runLogic('k1', actor, async () => {
      runs += 1;
      return 'must-not-run';
    });
    expect(cached).toBe('final-result');
    expect(runs).toBe(1);
  });

  test('blocks replay of unsafe in_flight effects and enforces double guard across policy changes', async () => {
    const backend = new MemoryCheckpointBackend();
    const actor = makeEmittingActor('wf/bash:0');
    await backend.saveEffects('run-guard', {
      version: 1,
      entries: {
        unsafeKey: inFlightEntry('unsafeKey', 'unsafe', 'stdout so far'),
        downgradedKey: inFlightEntry('downgradedKey', 'safe', 'partial'),
      },
      steps: {},
    });

    const journal = new DurableEffectJournal({ runId: 'run-guard', backend });
    await journal.load();
    let executed = 0;
    const neverRun = async () => {
      executed += 1;
      return 'nope';
    };

    await expect(
      journal.runLogic('unsafeKey', actor, neverRun, { policy: 'safe' }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(DurableEffectInterruptedError);
      const interrupted = error as DurableEffectInterruptedError;
      expect(interrupted.reason).toBe('interrupted');
      expect(interrupted.partialOutput).toBe('stdout so far');
      return true;
    });

    const formatted = await journal.runLogic('downgradedKey', actor, neverRun, {
      policy: 'unsafe',
      formatInterrupted: (ctx) => ({ interrupted: ctx.reason, partial: ctx.partialOutput }),
    });
    expect(formatted).toEqual({ interrupted: 'interrupted', partial: 'partial' });
    expect(executed).toBe(0);
  });

  test('retries safe in_flight effects up to restartLimit and then surfaces restart_limit', async () => {
    const backend = new MemoryCheckpointBackend();
    const actor = makeEmittingActor('wf/read:0');
    await backend.saveEffects('run-retry', {
      version: 1,
      entries: {
        safeKey: {
          key: 'safeKey',
          status: 'in_flight',
          recordedPolicy: 'safe',
          attempts: 1,
          partialOutput: '',
          updatedAt: '2026-11-27T00:00:00.000Z',
        },
      },
      steps: {},
    });

    const journal = new DurableEffectJournal({ runId: 'run-retry', backend, restartLimit: 2 });
    await journal.load();
    const result = await journal.runLogic('safeKey', actor, async () => 'recovered', {
      policy: 'safe',
    });
    expect(result).toBe('recovered');
    expect((await backend.loadEffects('run-retry'))?.entries['safeKey']?.attempts).toBe(2);

    await backend.saveEffects('run-limit', {
      version: 1,
      entries: {
        safeKey: {
          key: 'safeKey',
          status: 'in_flight',
          recordedPolicy: 'safe',
          attempts: 2,
          partialOutput: 'chunk',
          updatedAt: '2026-11-27T00:00:00.000Z',
        },
      },
      steps: {},
    });
    const capped = new DurableEffectJournal({ runId: 'run-limit', backend, restartLimit: 2 });
    await capped.load();
    await expect(
      capped.runLogic('safeKey', actor, async () => 'never', { policy: 'safe' }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(DurableEffectInterruptedError);
      expect((error as DurableEffectInterruptedError).reason).toBe('restart_limit');
      return true;
    });
  });

  test('memoizes runStep with first-write-wins semantics and deduplicates executeAction', async () => {
    const backend = new MemoryCheckpointBackend();
    const journal = new DurableEffectJournal({ runId: 'run-step', backend });
    let stepCalls = 0;
    let actionCalls = 0;

    expect(
      await journal.runStep('s1', () => {
        stepCalls += 1;
        return { token: 'first' };
      }),
    ).toEqual({ token: 'first' });

    const reloaded = new DurableEffectJournal({ runId: 'run-step', backend });
    await reloaded.load();
    expect(
      await reloaded.runStep('s1', () => {
        stepCalls += 1;
        return { token: 'second' };
      }),
    ).toEqual({ token: 'first' });
    expect(stepCalls).toBe(1);

    await reloaded.executeAction('action:0:0', () => {
      actionCalls += 1;
    });
    await reloaded.executeAction('action:0:0', () => {
      actionCalls += 1;
    });
    expect(actionCalls).toBe(1);
  });

  test('resolveLogicKey reuses latest key on restore and increments occurrence on live re-entry', async () => {
    const backend = new MemoryCheckpointBackend();
    const journal = new DurableEffectJournal({ runId: 'run-occ', backend });
    const actor = makeEmittingActor('wf/poll:0');

    const k0 = journal.resolveLogicKey('logic:wf/poll:0:abc', false);
    expect(k0).toBe('logic:wf/poll:0:abc');
    await journal.runLogic(k0, actor, async () => 'first');

    expect(journal.resolveLogicKey('logic:wf/poll:0:abc', true)).toBe('logic:wf/poll:0:abc');
    const k1 = journal.resolveLogicKey('logic:wf/poll:0:abc', false);
    expect(k1).toBe('logic:wf/poll:0:abc#1');
    await journal.runLogic(k1, actor, async () => 'second');
    expect(journal.resolveLogicKey('logic:wf/poll:0:abc', true)).toBe('logic:wf/poll:0:abc#1');
    expect(journal.resolveLogicKey('logic:wf/poll:0:abc', false)).toBe('logic:wf/poll:0:abc#2');
  });

  test('throttles partialOutput writes with persistWithinMs and flushes all chunks on commit or flush()', async () => {
    const base = new MemoryCheckpointBackend();
    let saveCount = 0;
    const countingBackend: typeof base = Object.assign(base, {
      saveEffects: async (runId: string, state: Parameters<typeof base.saveEffects>[1]) => {
        saveCount += 1;
        await MemoryCheckpointBackend.prototype.saveEffects.call(base, runId, state);
      },
    });
    const journal = new DurableEffectJournal({
      runId: 'run-throttle',
      backend: countingBackend,
      persistWithinMs: 5_000,
    });
    const actor = makeEmittingActor('wf/stream:0');

    const output = await journal.runLogic('k-stream', actor, async () => {
      actor.emitChunk('a');
      actor.emitChunk('b');
      actor.emitChunk('c');
      expect(saveCount).toBe(1);
      return 'done';
    });
    expect(output).toBe('done');
    expect(saveCount).toBe(2);
    expect((await base.loadEffects('run-throttle'))?.entries['k-stream']?.partialOutput).toBe(
      'abc',
    );
  });
});
