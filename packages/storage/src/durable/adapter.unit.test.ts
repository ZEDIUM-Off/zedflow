import { describe, expect, test } from 'vite-plus/test';
import type { AnyActor, CustomExecutableEffect } from 'xstate';
import { DurableExecutionCancelledError } from 'xstate/durable';
import { HostDurableAdapter } from './adapter.ts';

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
});
