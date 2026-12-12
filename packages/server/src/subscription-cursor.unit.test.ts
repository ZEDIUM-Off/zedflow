import { describe, expect, it } from 'vite-plus/test';
import type { RunUpdate } from '@zf/client';
import { SubscriptionCursor } from './subscription-cursor.ts';
import { snapshot, target } from '../tests/support/fake-host.ts';

describe('subscription cursor', () => {
  it('starts with a full snapshot and accepts sparse increasing revisions with contiguous notifications', () => {
    const cursor = new SubscriptionCursor(target);
    expect(cursor.initialized).toBe(false);
    expect(cursor.accept({ type: 'snapshot', view: snapshot(10) })).toBe(1);
    expect(cursor.initialized).toBe(true);
    expect(cursor.accept({ type: 'snapshot', view: snapshot(100) })).toBe(2);
    expect(cursor.accept({ type: 'emitted', event: { type: 'tick' } })).toBe(3);
  });
  it.each<RunUpdate>([
    { type: 'gap', dropped: 2 },
    { type: 'activity', event: { type: 'tick' } },
    { type: 'emitted', event: { type: 'tick' } },
    { type: 'snapshot', view: { ...snapshot(), projectId: 'other' } },
    { type: 'snapshot', view: { ...snapshot(), runId: 'other' } },
    { type: 'snapshot', view: snapshot(-1) },
  ])('rejects invalid initial update %j', (update) => {
    expect(() => new SubscriptionCursor(target).accept(update)).toThrow();
  });
  it.each([0, 2, 0.1, Number.MAX_SAFE_INTEGER + 1])(
    'rejects sequence gap or invalid sequence %s',
    (sequence) => {
      expect(() =>
        new SubscriptionCursor(target).accept({ type: 'snapshot', view: snapshot() }, sequence),
      ).toThrow();
    },
  );
  it.each([0, 1])('rejects repeated or regressing revision %s', (version) => {
    const cursor = new SubscriptionCursor(target);
    cursor.accept({ type: 'snapshot', view: snapshot(1) });
    expect(() => cursor.accept({ type: 'snapshot', view: snapshot(version) })).toThrow();
  });
});
