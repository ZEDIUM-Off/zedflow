import { describe, expect, test } from 'vite-plus/test';
import { DurableExecutionCancelledError } from 'xstate/durable';
import { EventQueue } from './event-queue.ts';

describe('EventQueue', () => {
  test('delivers queued events in FIFO order and resolves waiting consumers', async () => {
    const queue = new EventQueue();
    queue.push({ type: 'FIRST' });
    queue.push({ type: 'SECOND' });
    expect(queue.size).toBe(2);

    expect(await queue.take()).toEqual({ type: 'FIRST' });
    expect(await queue.take()).toEqual({ type: 'SECOND' });

    const pending = queue.take();
    queue.push({ type: 'THIRD' });
    expect(await pending).toEqual({ type: 'THIRD' });
  });

  test('rejects pending and future waiters when aborted directly or via AbortSignal', async () => {
    const controller = new AbortController();
    const queue = new EventQueue(controller.signal);
    const pending = queue.take();

    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(DurableExecutionCancelledError);
    expect(queue.isAborted).toBe(true);
    await expect(queue.take()).rejects.toBeInstanceOf(DurableExecutionCancelledError);

    queue.push({ type: 'IGNORED' });
    expect(queue.size).toBe(0);
  });
});
