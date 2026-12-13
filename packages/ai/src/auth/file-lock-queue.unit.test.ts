import { describe, expect, test } from 'vite-plus/test';
import { serializeFileLock } from './file-lock-queue.ts';

describe('serializeFileLock', () => {
  test('serializes concurrent work on the same file path in FIFO order', async () => {
    const order: string[] = [];
    const first = serializeFileLock('/tmp/auth-queue-a.json', async () => {
      order.push('first:start');
      await new Promise((resolve) => setTimeout(resolve, 40));
      order.push('first:end');
      return 1;
    });
    const second = serializeFileLock('/tmp/auth-queue-a.json', async () => {
      order.push('second:start');
      order.push('second:end');
      return 2;
    });

    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(order).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
  });

  test('cancels a waiting caller via AbortSignal without allowing later callers to overlap active work', async () => {
    const order: string[] = [];
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = serializeFileLock('/tmp/auth-queue-b.json', async () => {
      order.push('first:start');
      await firstGate;
      order.push('first:end');
    });

    const controller = new AbortController();
    const aborted = serializeFileLock(
      '/tmp/auth-queue-b.json',
      async () => {
        order.push('aborted:ran');
      },
      controller.signal,
    );
    const third = serializeFileLock('/tmp/auth-queue-b.json', async () => {
      order.push('third:start');
    });

    controller.abort(new Error('cancelled'));
    await expect(aborted).rejects.toThrow('cancelled');
    expect(order).toEqual(['first:start']);

    releaseFirst?.();
    await Promise.all([first, third]);
    expect(order).toEqual(['first:start', 'first:end', 'third:start']);
  });
});
