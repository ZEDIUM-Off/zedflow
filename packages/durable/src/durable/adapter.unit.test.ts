import { describe, expect, test } from 'vite-plus/test';
import type { AnyActor, CustomExecutableEffect } from 'xstate';
import { DurableExecutionCancelledError } from 'xstate/durable';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { HostDurableAdapter } from './adapter.ts';
import { DurableEffectJournal } from './effect-journal.ts';

const fakeActor = (address: string): AnyActor => ({ address }) as unknown as AnyActor;

const makeAction = (fn: () => void | Promise<void>): CustomExecutableEffect => ({
  kind: 'action',
  type: 'customEffect',
  action: fn,
  params: undefined,
  args: [],
  exec: () => fn(),
});

describe('HostDurableAdapter', () => {
  test('memoizes custom action execution by metadata.id and retries after failure', async () => {
    const adapter = new HostDurableAdapter({ runId: 'run-memo', liveTimers: false });
    let runs = 0;
    const action = makeAction(() => {
      runs += 1;
    });
    const meta = { id: '0:0', transitionIndex: 0, effectIndex: 0 };

    await adapter.executeAction(action, meta, {});
    await adapter.executeAction(action, meta, {});
    expect(runs).toBe(1);

    let flakyCalls = 0;
    const flaky = makeAction(() => {
      flakyCalls += 1;
      if (flakyCalls === 1) {
        throw new Error('transient');
      }
    });
    const flakyMeta = { id: '1:0', transitionIndex: 1, effectIndex: 0 };
    await expect(adapter.executeAction(flaky, flakyMeta, {})).rejects.toThrow('transient');
    await adapter.executeAction(flaky, flakyMeta, {});
    expect(flakyCalls).toBe(2);
  });

  test('wakes waitForEvent on external push, due timer, or aborts with cancellation error', async () => {
    let clock = 100;
    const adapter = new HostDurableAdapter({
      runId: 'run-wait',
      now: () => clock,
      liveTimers: false,
    });
    expect(adapter.executionId).toBe('run-wait');
    expect(adapter.now()).toBe(100);

    adapter.enqueueRootEvent(undefined, { type: 'EXT' });
    expect(await adapter.waitForEvent({ id: 'event:0', transitionIndex: 0 })).toEqual({
      type: 'EXT',
    });

    adapter.scheduleTimer(fakeActor('wf'), { id: 'delay1', occurrence: 1 }, 25);
    clock = 130;
    expect(await adapter.waitForEvent({ id: 'event:1', transitionIndex: 1 })).toEqual({
      type: 'xstate.timer',
      id: 'delay1',
      occurrence: 1,
    });

    const waiting = adapter.waitForEvent({ id: 'event:2', transitionIndex: 2 });
    adapter.abort();
    await expect(waiting).rejects.toBeInstanceOf(DurableExecutionCancelledError);
  });

  test('tracks in-flight runLogic promises until settled', async () => {
    const adapter = new HostDurableAdapter({ runId: 'run-logic', liveTimers: false });
    const holder: { resolve?: (value: string) => void } = {};
    const pending = new Promise<string>((resolve) => {
      holder.resolve = resolve;
    });
    const promise = adapter.runLogic(fakeActor('wf/child:0'), () => pending);

    expect(adapter.inFlightLogic.size).toBe(1);
    holder.resolve?.('done');
    expect(await promise).toBe('done');
    await Promise.resolve();
    expect(adapter.inFlightLogic.size).toBe(0);
  });

  test('delegates runLogic, scoped runStep, and executeAction to DurableEffectJournal', async () => {
    const backend = new MemoryCheckpointBackend();
    const journal = new DurableEffectJournal({ runId: 'run-j', backend });
    const adapter = new HostDurableAdapter({
      runId: 'run-j',
      liveTimers: false,
      journal,
      resolveEffectPolicy: () => ({ policy: 'safe' }),
    });
    const actor = {
      address: 'wf/worker:0',
      getSnapshot: () => ({ status: 'active', input: { id: 7 } }),
    } as unknown as AnyActor;

    let stepRuns = 0;
    const result = await adapter.runLogic(actor, async () => {
      const first = await adapter.runStep(actor, 'fetch', () => {
        stepRuns += 1;
        return 'cached-step';
      });
      const second = await adapter.runStep(actor, 'fetch', () => {
        stepRuns += 1;
        return 'recomputed';
      });
      return `${String(first)}:${String(second)}`;
    });

    expect(result).toBe('cached-step:cached-step');
    expect(stepRuns).toBe(1);
    const saved = await backend.loadEffects('run-j');
    const stepKeys = Object.keys(saved?.steps ?? {});
    expect(stepKeys).toHaveLength(1);
    expect(stepKeys[0]).toMatch(/^logic:wf\/worker:0:[0-9a-f]{12}:step:fetch$/);

    let actionRuns = 0;
    const action = makeAction(() => {
      actionRuns += 1;
    });
    await adapter.executeAction(action, { id: '2:0', transitionIndex: 2, effectIndex: 0 }, {});
    await adapter.executeAction(action, { id: '2:0', transitionIndex: 2, effectIndex: 0 }, {});
    expect(actionRuns).toBe(1);
    expect((await backend.loadEffects('run-j'))?.entries['action:2:0']?.status).toBe('committed');
  });

  test('routes child-actor timers to deliverChildTimer and forwards deadLetter events', () => {
    let clock = 0;
    const childTimers: Array<{ source: string; type: string }> = [];
    const deadLetters: Array<{ reason: string; eventType: string }> = [];
    const adapter = new HostDurableAdapter({
      runId: 'run-child-timer',
      now: () => clock,
      liveTimers: false,
      getRootAddress: () => 'wf',
      deliverChildTimer: (source, event) => {
        childTimers.push({ source, type: event.type });
      },
      onDeadLetter: (record) => {
        deadLetters.push({ reason: record.reason, eventType: record.event.type });
      },
    });

    adapter.scheduleTimer(fakeActor('wf/child:0'), { id: 'childDelay', occurrence: 1 }, 10);
    clock = 15;
    adapter.timers.advanceTo(clock);
    expect(childTimers).toEqual([{ source: 'wf/child:0', type: 'xstate.timer' }]);
    expect(adapter.events.size).toBe(0);

    adapter.deadLetter(fakeActor('wf'), undefined, { type: 'ORPHAN' }, 'missingTarget');
    expect(deadLetters).toEqual([{ reason: 'missingTarget', eventType: 'ORPHAN' }]);
  });
});
