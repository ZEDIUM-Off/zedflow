import { describe, expect, expectTypeOf, it } from 'vite-plus/test';
import { Cell } from '../tests/support/cell.ts';
import { createReadable, type Readable } from './readable.ts';

describe('createReadable', () => {
  it('is lazy, shares its source, delivers one initial value, and reconnects cleanly', () => {
    const source = new Cell(1);
    const value = createReadable(source.get, source.subscribe);
    expectTypeOf(value).toEqualTypeOf<Readable<number>>();
    expect(value.get()).toBe(1);
    expect(source.connections).toBe(0);
    const seen: number[] = [];
    const callback = (next: number) => seen.push(next);
    const stopA = value.subscribe(callback);
    const stopB = value.subscribe(callback);
    expect(seen).toEqual([1, 1]);
    expect(source.readers).toBe(1);
    source.set(2);
    source.set(2);
    expect(seen).toEqual([1, 1, 2, 2]);
    stopA();
    stopA();
    source.set(3);
    expect(seen).toEqual([1, 1, 2, 2, 3]);
    stopB();
    stopB();
    expect(source.disconnections).toBe(1);
    source.set(4);
    expect(value.get()).toBe(4);
    const stopC = value.subscribe(callback);
    expect(source.connections).toBe(2);
    expect(seen.at(-1)).toBe(4);
    stopC();
    expect(source.readers).toBe(0);
  });

  it('shares selectors lazily and keeps cross-projection reads coherent', () => {
    const source = new Cell({ count: 0, label: 'zero' });
    const value = createReadable(source.get, source.subscribe);
    const count = value.select((next) => next.count);
    const label = value.select((next) => next.label);
    const counts: number[] = [];
    const labels: string[] = [];
    const stopCount = count.subscribe((next) => {
      counts.push(next);
      labels.push(label.get());
    });
    const stopLabel = label.subscribe(() => {});
    source.set({ count: 1, label: 'one' });
    source.set({ count: 1, label: 'another one' });
    expect(counts).toEqual([0, 1]);
    expect(labels).toEqual(['zero', 'one']);
    expect(source.connections).toBe(1);
    stopCount();
    stopLabel();
    expect(source.readers).toBe(0);
  });

  it('does not deliver an older value after a reentrant update or to an unsubscribed reader', () => {
    const source = new Cell(0);
    const value = createReadable(source.get, source.subscribe);
    const seen: number[] = [];
    const stopA = value.subscribe((next) => {
      if (next === 1) {
        source.set(2);
      }
    });
    const stopB = value.subscribe((next) => seen.push(next));
    source.set(1);
    expect(seen).toEqual([0, 2]);
    stopA();
    stopB();
    const later = { stop: () => {} };
    const stopC = value.subscribe((next) => {
      if (next === 3) {
        later.stop();
      }
    });
    later.stop = value.subscribe((next) => seen.push(next));
    source.set(3);
    expect(seen).toEqual([0, 2, 2]);
    stopC();
  });

  it('notifies other readers when one throws and cleans up an initial failure', () => {
    const source = new Cell(0);
    const value = createReadable(source.get, source.subscribe);
    expect(() =>
      value.subscribe(() => {
        throw new Error('initial');
      }),
    ).toThrow('initial');
    expect(source.readers).toBe(0);
    const seen: number[] = [];
    const stopA = value.subscribe((next) => {
      if (next > 0) {
        throw new Error('observer');
      }
    });
    const stopB = value.subscribe((next) => seen.push(next));
    expect(() => source.set(1)).toThrow(AggregateError);
    expect(seen).toEqual([0, 1]);
    stopA();
    stopB();
    expect(source.readers).toBe(0);
  });

  it('allows selector equality and undefined values', () => {
    const source = new Cell<number | undefined>(undefined);
    const value = createReadable(source.get, source.subscribe);
    const grouped = value.select(
      (next) => ({ present: next !== undefined }),
      (a, b) => a.present === b.present,
    );
    const seen: boolean[] = [];
    const stop = grouped.subscribe((next) => seen.push(next.present));
    source.set(1);
    source.set(2);
    source.set(undefined);
    expect(seen).toEqual([false, true, false]);
    stop();
  });
});
