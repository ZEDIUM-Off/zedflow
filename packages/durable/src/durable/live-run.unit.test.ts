import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { createDurable } from 'xstate/durable';
import { HostDurableAdapter } from './adapter.ts';
import { LiveRun } from './live-run.ts';

const initial = () => {
  const machine = createMachine({ id: 'live', initial: 'open', states: { open: {} } });
  const durable = createDurable(machine, new HostDurableAdapter({ runId: 'live' }));
  const [snapshot] = durable.initialTransition();
  return { snapshot, checkpoint: durable.checkpoint(snapshot) };
};

describe('LiveRun', () => {
  test('broadcasts one consistent view, isolates observers and releases listeners on end', () => {
    const live = new LiveRun(
      2,
      () => undefined,
      () => undefined,
    );
    const one = live.attach();
    const two = live.attach();
    const seen: unknown[] = [];
    one.subscribe((view) => seen.push(view));
    two.subscribe(() => {
      throw new Error('host listener failed');
    });
    const state = initial();
    live.publish(state.snapshot, state.checkpoint);
    expect(one.getSnapshot()).toBe(two.getSnapshot());
    expect(seen[1]).toBe(one.getSnapshot());
    live.end('waiting');
    expect(one.getSnapshot().phase).toBe('waiting');
    expect(seen).toHaveLength(3);
    expect(one.send({ type: 'A' }, { requestId: 'after' }).accepted).toBe(false);
    one.disconnect();
    expect(() => one.send({ type: 'A' }, { requestId: 'no' })).toThrow(/disconnected/);
  });
});

test('the same host callback has independent registrations and disconnect wins during broadcast', () => {
  const live = new LiveRun(
    2,
    () => undefined,
    () => undefined,
  );
  const one = live.attach();
  const two = live.attach();
  const revisions: number[] = [];
  const listener = (view: { readonly revision: number }): void => {
    revisions.push(view.revision);
  };
  one.subscribe(listener);
  two.subscribe(listener);
  const state = initial();
  live.publish(state.snapshot, state.checkpoint);
  expect(revisions).toEqual([0, 0, 1, 1]);
  one.disconnect();
  live.publish(state.snapshot, state.checkpoint);
  expect(revisions).toEqual([0, 0, 1, 1, 2]);
  const three = live.attach();
  two.subscribe((view) => {
    if (view.revision === 3) {
      three.disconnect();
    }
  });
  three.subscribe(listener);
  live.publish(state.snapshot, state.checkpoint);
  expect(revisions).toEqual([0, 0, 1, 1, 2, 2, 3]);
  expect(() => three.subscribe(listener)).toThrow(/disconnected/);
});
