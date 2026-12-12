import { appendFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import type { AnyActor } from 'xstate';
import type { EffectJournalEvent } from '../backends/contract.ts';
import { openFsBackend } from '../backends/fs-backend.ts';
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

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('DurableEffectJournal', () => {
  test('load repairs a torn journal under the session lock before later appends', async () => {
    await mkdir('.artifacts', { recursive: true });
    const dir = await mkdtemp('.artifacts/journal-repair-');
    directories.push(dir);
    const backend = openFsBackend(dir);
    const release = await backend.acquireRunLock('repair');
    try {
      await backend.appendEffectEvent('repair', { kind: 'step', key: 'before', value: '你好' });
      const file = backend.layout.effectsFile('repair');
      const valid = await readFile(file, 'utf8');
      await appendFile(file, '{"kind":"step","key":"torn');
      const journal = new DurableEffectJournal({ runId: 'repair', backend });
      await journal.load();
      expect(await readFile(file, 'utf8')).toBe(valid);
      expect(journal.snapshot().steps).toEqual({ before: '你好' });
      await journal.runStep('after', () => 42);
      expect((await backend.loadEffects('repair'))?.steps).toEqual({ before: '你好', after: 42 });
    } finally {
      await release();
    }
  });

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
    await backend.appendEffectEvent('run-guard', {
      kind: 'entry',
      entry: inFlightEntry('unsafeKey', 'unsafe', 'stdout so far'),
    });
    await backend.appendEffectEvent('run-guard', {
      kind: 'entry',
      entry: inFlightEntry('downgradedKey', 'safe', 'partial'),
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
    await backend.appendEffectEvent('run-retry', {
      kind: 'entry',
      entry: inFlightEntry('safeKey', 'safe', '', 1),
    });

    const journal = new DurableEffectJournal({ runId: 'run-retry', backend, restartLimit: 2 });
    await journal.load();
    const result = await journal.runLogic('safeKey', actor, async () => 'recovered', {
      policy: 'safe',
    });
    expect(result).toBe('recovered');
    expect((await backend.loadEffects('run-retry'))?.entries['safeKey']?.attempts).toBe(2);

    await backend.appendEffectEvent('run-limit', {
      kind: 'entry',
      entry: inFlightEntry('safeKey', 'safe', 'chunk', 2),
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

  test('emits incremental appendEffectEvent writes, throttles partialOutput, and flushes dirty chunks', async () => {
    const base = new MemoryCheckpointBackend();
    const appended: EffectJournalEvent[] = [];
    const countingBackend: typeof base = Object.assign(base, {
      appendEffectEvent: async (runId: string, event: EffectJournalEvent) => {
        appended.push(event);
        await MemoryCheckpointBackend.prototype.appendEffectEvent.call(base, runId, event);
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
      expect(appended).toHaveLength(1);
      await journal.flush();
      expect(appended).toHaveLength(2);
      expect(appended[1]?.kind === 'entry' && appended[1].entry.partialOutput).toBe('ab');
      actor.emitChunk('c');
      return 'done';
    });
    expect(output).toBe('done');
    expect(appended).toHaveLength(3);
    expect(appended[0]?.kind === 'entry' && appended[0].entry.status).toBe('in_flight');
    expect(appended[2]?.kind === 'entry' && appended[2].entry.status).toBe('committed');
    expect((await base.loadEffects('run-throttle'))?.entries['k-stream']?.partialOutput).toBe(
      'abc',
    );
  });
  test('surfaces background partial append errors from flush without unhandled rejections', async () => {
    const backend = new MemoryCheckpointBackend();
    let writes = 0;
    const append = backend.appendEffectEvent.bind(backend);
    backend.appendEffectEvent = async (runId, event) => {
      writes += 1;
      if (writes === 2) {
        throw new Error('partial write failed');
      }
      await append(runId, event);
    };
    const journal = new DurableEffectJournal({
      runId: 'partial-failure',
      backend,
      persistWithinMs: 0,
    });
    const actor = makeEmittingActor('wf/tool:0');
    await expect(
      journal.runLogic('k', actor, async () => {
        actor.emitChunk('chunk');
        await Promise.resolve();
        return 'done';
      }),
    ).rejects.toThrow('partial write failed');
    await expect(journal.flush()).rejects.toThrow('partial write failed');
  });
});

test.each(['resolve', 'reject'])(
  'closing a journal fences late %s and output while retaining unsafe uncertainty',
  async (settlement) => {
    const backend = new MemoryCheckpointBackend();
    const journal = new DurableEffectJournal({ runId: 'closed', backend });
    const actor = makeEmittingActor('wf/tool:0');
    const controls: {
      finish: (value: string) => void;
      fail: (error: Error) => void;
      entered: () => void;
    } = {
      finish: () => undefined,
      fail: () => undefined,
      entered: () => undefined,
    };
    const gate = new Promise<string>((resolve, reject) => {
      controls.finish = resolve;
      controls.fail = reject;
    });
    const entered = new Promise<void>((resolve) => {
      controls.entered = resolve;
    });
    const execution = journal.runLogic('old', actor, async () => {
      actor.emitChunk('before');
      controls.entered();
      return gate;
    });
    const outcome = execution.catch((error: unknown) => error);
    await entered;
    await journal.flush({ close: true });
    const saved = await backend.loadEffects('closed');
    expect(saved?.entries['old']).toMatchObject({
      status: 'in_flight',
      recordedPolicy: 'unsafe',
      partialOutput: 'before',
    });
    const resumed = new DurableEffectJournal({ runId: 'closed', backend });
    await resumed.load();
    await expect(resumed.runLogic('old', actor, async () => 'must-not-run')).rejects.toBeInstanceOf(
      DurableEffectInterruptedError,
    );
    const recovered = await backend.loadEffects('closed');
    actor.emitChunk('late');
    if (settlement === 'resolve') {
      controls.finish('late result');
    } else {
      controls.fail(new Error('late rejection'));
    }
    await outcome;
    await journal.flush({ close: true });
    expect(await backend.loadEffects('closed')).toEqual(recovered);
  },
);
