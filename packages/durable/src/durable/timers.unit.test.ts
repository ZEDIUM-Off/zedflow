import { describe, expect, test, vi } from 'vite-plus/test';
import {
  DurableTimerScheduler,
  MAX_HOST_TIMEOUT_MS,
  type TimerRecord,
  timerLogicalId,
  toTimerEvent,
} from './timers.ts';

describe('DurableTimerScheduler', () => {
  test('schedules, deduplicates by occurrence, and advances deterministically', () => {
    let clock = 1000;
    const fired: TimerRecord[] = [];
    const scheduler = new DurableTimerScheduler({
      now: () => clock,
      live: false,
      onFire: (record) => fired.push(record),
    });

    const first = scheduler.schedule('wf', { id: 'retry', occurrence: 1 }, 50);
    clock = 1020;
    const duplicate = scheduler.schedule('wf', { id: 'retry', occurrence: 1 }, 50);
    expect(duplicate.scheduledAt).toBe(1000);
    expect(first.id).toBe(timerLogicalId('wf', { id: 'retry' }));

    expect(scheduler.dueAt(1049)).toEqual([]);
    expect(scheduler.dueAt(1050).map((item) => item.id)).toEqual([first.id]);

    const triggered = scheduler.advanceTo(1050);
    expect(triggered).toHaveLength(1);
    expect(triggered[0]?.fired).toBe(true);
    expect(fired).toHaveLength(1);
    expect(scheduler.pending()).toEqual([]);
    expect(toTimerEvent({ id: 'retry', occurrence: 1 })).toEqual({
      type: 'xstate.timer',
      id: 'retry',
      occurrence: 1,
    });
  });

  test('cancels single timers and all timers for an actor address', () => {
    const scheduler = new DurableTimerScheduler({ now: () => 500, live: false });
    scheduler.schedule('wf', { seq: 1, occurrence: 1 }, 100);
    scheduler.schedule('wf', { event: { type: 'xstate.after' } }, 20);
    scheduler.schedule('other', { id: 'keep' }, 200);

    expect(scheduler.cancel('wf', { seq: 1, occurrence: 99 })).toBe(true);
    expect(scheduler.cancel('wf', { seq: 1 })).toBe(false);
    expect(scheduler.cancelAll('wf')).toBe(1);
    expect(scheduler.pending().map((item) => item.sourceAddress)).toEqual(['other']);
  });

  test('fires live host timers via setTimeout and cleans up on dispose', async () => {
    const fired: TimerRecord[] = [];
    const scheduler = new DurableTimerScheduler({
      live: true,
      onFire: (record) => fired.push(record),
    });
    scheduler.schedule('wf', { id: 'soon', occurrence: 1 }, 15);
    scheduler.schedule('wf', { id: 'later', occurrence: 1 }, 500);

    await new Promise((resolve) => setTimeout(resolve, 40));
    scheduler.dispose();

    expect(fired.map((item) => item.id)).toEqual([timerLogicalId('wf', { id: 'soon' })]);
  });

  test('chunks live host timers beyond MAX_HOST_TIMEOUT_MS and respects cancel across slices', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000);
      const fired: TimerRecord[] = [];
      const scheduler = new DurableTimerScheduler({
        live: true,
        onFire: (record) => fired.push(record),
      });
      scheduler.schedule('wf', { id: 'long', occurrence: 1 }, MAX_HOST_TIMEOUT_MS + 5_000);
      scheduler.schedule('wf', { id: 'cancelled', occurrence: 1 }, MAX_HOST_TIMEOUT_MS + 8_000);

      vi.advanceTimersByTime(MAX_HOST_TIMEOUT_MS);
      expect(fired).toEqual([]);

      expect(scheduler.cancel('wf', { id: 'cancelled' })).toBe(true);
      vi.advanceTimersByTime(4_999);
      expect(fired).toEqual([]);

      vi.advanceTimersByTime(1);
      expect(fired.map((item) => item.id)).toEqual([timerLogicalId('wf', { id: 'long' })]);

      vi.advanceTimersByTime(10_000);
      expect(fired).toHaveLength(1);
      scheduler.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
