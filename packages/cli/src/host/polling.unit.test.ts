import { afterEach, expect, test, vi } from 'vite-plus/test';
import { RunPolling } from './polling.ts';

afterEach(() => vi.useRealTimers());

test('RunPolling shares reads, skips active owners and stops after the last observer', async () => {
  vi.useFakeTimers();
  const active = new Set<string>();
  const read = vi.fn(async () => undefined);
  const polling = new RunPolling(active, read);
  const target = { projectId: 'project', runId: 'one' };
  const one = polling.watch(target);
  const two = polling.watch(target);
  await vi.advanceTimersByTimeAsync(100);
  expect(read).toHaveBeenCalledTimes(1);
  active.add('one');
  await vi.advanceTimersByTimeAsync(500);
  expect(read).toHaveBeenCalledTimes(1);
  one();
  active.delete('one');
  await vi.advanceTimersByTimeAsync(100);
  expect(read).toHaveBeenCalledTimes(2);
  two();
  two();
  await vi.advanceTimersByTimeAsync(1000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});
