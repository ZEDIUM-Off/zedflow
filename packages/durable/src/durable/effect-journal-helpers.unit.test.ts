import { describe, expect, test } from 'vite-plus/test';
import type { EffectJournalEntry } from '../backends/contract.ts';
import { createPartialFlusher, resolveOccurrenceKey } from './effect-journal-helpers.ts';

const makeEntry = (
  key: string,
  status: EffectJournalEntry['status'],
  overrides: Partial<EffectJournalEntry> = {},
): EffectJournalEntry => ({
  key,
  status,
  recordedPolicy: 'safe',
  attempts: 1,
  partialOutput: '',
  updatedAt: '2026-11-30T00:00:00.000Z',
  ...overrides,
});

describe('effect-journal-helpers', () => {
  test('resolveOccurrenceKey reuses latest on restore or in_flight and increments after settlement', () => {
    const base = 'logic:wf/tool:0:abc';
    expect(resolveOccurrenceKey({}, base, false)).toBe(base);
    expect(resolveOccurrenceKey({ [base]: makeEntry(base, 'in_flight') }, base, false)).toBe(base);
    expect(resolveOccurrenceKey({ [base]: makeEntry(base, 'committed') }, base, true)).toBe(base);
    expect(resolveOccurrenceKey({ [base]: makeEntry(base, 'committed') }, base, false)).toBe(
      `${base}#1`,
    );
    const entries = {
      [base]: makeEntry(base, 'committed'),
      [`${base}#1`]: makeEntry(`${base}#1`, 'failed'),
    };
    expect(resolveOccurrenceKey(entries, base, true)).toBe(`${base}#1`);
    expect(resolveOccurrenceKey(entries, base, false)).toBe(`${base}#2`);
  });

  test('createPartialFlusher flushes immediately when delay <= 0 and coalesces timers when positive', async () => {
    let flushes = 0;
    const immediate = createPartialFlusher(0, async () => {
      flushes += 1;
    });
    immediate.schedule();
    await Promise.resolve();
    expect(flushes).toBe(1);
    expect(immediate.isDirty()).toBe(false);

    let delayedFlushes = 0;
    const delayed = createPartialFlusher(15, async () => {
      delayedFlushes += 1;
    });
    delayed.schedule();
    delayed.schedule();
    expect(delayed.isDirty()).toBe(true);
    expect(delayedFlushes).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(delayedFlushes).toBe(1);
    delayed.clear();
    expect(delayed.isDirty()).toBe(false);
  });
});
