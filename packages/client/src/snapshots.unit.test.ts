import { describe, expect, it } from 'vite-plus/test';
import { Cell } from '../tests/support/cell.ts';
import type { ActorSnapshot, ActorSource } from './actor-source.ts';
import { SnapshotFeed } from './snapshots.ts';

type Snapshot = ActorSnapshot<string, number>;
const snapshot = (version: number): Snapshot => ({
  version,
  state: 'idle',
  status: 'active',
  data: version,
});
const channel = (cell: Cell<Snapshot>): ActorSource<string, never, never, number> => ({
  getSnapshot: cell.get,
  subscribe: cell.subscribe,
  send: () => {},
});

describe('SnapshotFeed', () => {
  it('shares one source, ignores duplicate and out-of-order versions, and refreshes after idle', async () => {
    const cell = new Cell(snapshot(0));
    const feed = new SnapshotFeed(channel(cell));
    const seen: number[] = [];
    const stop = feed.value.subscribe((next) => seen.push(next.version));
    const stopOther = feed.value.subscribe(() => {});
    cell.set(snapshot(2));
    cell.set(snapshot(1));
    cell.set(snapshot(2));
    expect(seen).toEqual([0, 2]);
    expect(feed.value.get().version).toBe(2);
    expect(cell.readers).toBe(1);
    stop();
    stopOther();
    cell.set(snapshot(3));
    expect((await feed.resync()).version).toBe(3);
    expect(feed.value.get().version).toBe(3);
    expect(cell.readers).toBe(0);
  });

  it('publishes authoritative resyncs and never rolls back newer live state', async () => {
    const cell = new Cell(snapshot(0));
    const deferred = { deliver: (_value: Snapshot): void => {} };
    const response = new Promise<Snapshot>((resolve) => {
      deferred.deliver = resolve;
    });
    const feed = new SnapshotFeed({ ...channel(cell), resync: () => response });
    const seen: number[] = [];
    const stop = feed.value.subscribe((next) => seen.push(next.version));
    const resync = feed.resync();
    cell.set(snapshot(5));
    deferred.deliver(snapshot(3));
    expect((await resync).version).toBe(5);
    expect(seen).toEqual([0, 5]);
    stop();
    const authoritative = new SnapshotFeed({ ...channel(cell), resync: () => snapshot(8) });
    const refreshed: number[] = [];
    const stopRefresh = authoritative.value.subscribe((next) => refreshed.push(next.version));
    await authoritative.resync();
    expect(refreshed).toEqual([5, 8]);
    expect(authoritative.value.get().version).toBe(8);
    stopRefresh();
  });

  it('rejects invalid versions and propagates resync failures without damaging live observation', async () => {
    const cell = new Cell(snapshot(0));
    const feed = new SnapshotFeed({
      ...channel(cell),
      resync: () => Promise.reject(new Error('offline')),
    });
    const stop = feed.value.subscribe(() => {});
    await expect(feed.resync()).rejects.toThrow('offline');
    for (const invalid of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => cell.set(snapshot(invalid))).toThrow(RangeError);
    }
    cell.set(snapshot(1));
    expect(feed.value.get().version).toBe(1);
    stop();
    expect(cell.readers).toBe(0);
  });
});

it('releases the upstream subscription if reading the connection snapshot fails', () => {
  const cell = new Cell(snapshot(0));
  let reads = 0;
  const feed = new SnapshotFeed({
    ...channel(cell),
    getSnapshot: () => snapshot(++reads === 2 ? -1 : 0),
  });
  expect(() => feed.value.subscribe(() => {})).toThrow(RangeError);
  expect(cell.readers).toBe(0);
  const stop = feed.value.subscribe(() => {});
  expect(cell.readers).toBe(1);
  stop();
});
