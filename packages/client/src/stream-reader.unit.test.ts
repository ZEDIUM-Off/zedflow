import { describe, expect, it } from 'vite-plus/test';
import { Cell } from '../tests/support/cell.ts';
import { MAX_STREAM_CAPACITY, StreamReader } from './stream-reader.ts';

describe('StreamReader', () => {
  it('connects on demand, buffers synchronous source initial values, and releases on return', async () => {
    const source = new Cell<string | undefined>(undefined);
    const reader = new StreamReader(source.subscribe, { capacity: 1 });
    expect(source.readers).toBe(0);
    expect(await reader.next()).toEqual({ done: false, value: { value: undefined, dropped: 0 } });
    expect(source.readers).toBe(1);
    const pending = reader.next();
    source.set('next');
    expect(await pending).toEqual({ done: false, value: { value: 'next', dropped: 0 } });
    await reader.return();
    await reader.return();
    expect(await reader.next()).toEqual({ done: true, value: undefined });
    expect(source.readers).toBe(0);
    expect(source.disconnections).toBe(1);
  });

  it('drops oldest values independently and reports each gap once', async () => {
    const source = new Cell(0);
    const slow = new StreamReader(source.subscribe, { capacity: 2 });
    const fast = new StreamReader(source.subscribe, { capacity: 2 });
    await slow.next();
    await fast.next();
    const seen: number[] = [];
    for (const value of [1, 2, 3, 4]) {
      const waiting = fast.next();
      source.set(value);
      seen.push((await waiting).value?.value ?? -1);
    }
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(await slow.next()).toEqual({ done: false, value: { value: 3, dropped: 2 } });
    expect(await slow.next()).toEqual({ done: false, value: { value: 4, dropped: 0 } });
    await slow.return();
    await fast.return();
    expect(source.readers).toBe(0);
  });

  it('aborts pending reads, honors pre-abort, and rejects concurrent next calls', async () => {
    const source = new Cell(0);
    const controller = new AbortController();
    const reader = new StreamReader(source.subscribe, { signal: controller.signal });
    await reader.next();
    const pending = reader.next();
    await expect(reader.next()).rejects.toThrow('one pending');
    controller.abort();
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(source.readers).toBe(0);
    const aborted = new StreamReader(source.subscribe, { signal: controller.signal });
    expect(await aborted.next()).toEqual({ done: true, value: undefined });
    expect(source.connections).toBe(1);
  });

  it('releases its subscription when a for-await consumer breaks', async () => {
    const source = new Cell(7);
    const reader = new StreamReader(source.subscribe, {});
    const seen: number[] = [];
    for await (const frame of reader) {
      seen.push(frame.value);
      break;
    }
    expect(seen).toEqual([7]);
    expect(source.readers).toBe(0);
  });

  it('rejects failed connections and closes without leaving a pending reader', async () => {
    const reader = new StreamReader<number>(() => {
      throw new Error('offline');
    }, {});
    await expect(reader.next()).rejects.toThrow('offline');
    expect(await reader.next()).toEqual({ done: true, value: undefined });
    await reader.return();
  });

  it('cleans up pending reads even when an upstream disposer throws', async () => {
    const reader = new StreamReader<number>(
      () => () => {
        throw new Error('dispose');
      },
      {},
    );
    const pending = reader.next();
    await expect(reader.return()).rejects.toThrow('dispose');
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(await reader.return()).toEqual({ done: true, value: undefined });
  });

  it('enforces a finite positive capacity at creation', () => {
    const source = new Cell(0);
    for (const capacity of [0, -1, 1.5, Infinity, MAX_STREAM_CAPACITY + 1]) {
      expect(() => new StreamReader(source.subscribe, { capacity })).toThrow(RangeError);
    }
    expect(source.connections).toBe(0);
  });
});
