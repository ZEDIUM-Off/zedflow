import { describe, expect, test } from 'vite-plus/test';
import type { EffectJournalEntry, EffectJournalEvent } from '../backends/contract.ts';
import { foldEffectJournalLines, serializeEffectEvent } from './effect-journal-codec.ts';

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

describe('effect-journal-codec', () => {
  test('serializes and folds JSONL events with latest-entry-wins and first-step-wins semantics', () => {
    const events: EffectJournalEvent[] = [
      { kind: 'entry', entry: makeEntry('k1', 'in_flight', { partialOutput: 'part-1' }) },
      {
        kind: 'entry',
        entry: makeEntry('k1', 'committed', { partialOutput: 'part-1|2', output: { ok: true } }),
      },
      { kind: 'step', key: 's1', value: { first: true } },
      { kind: 'step', key: 's1', value: { second: true } },
      { kind: 'step', key: 's-undef', value: undefined },
    ];
    const lines = events.map((event) => serializeEffectEvent(event));
    expect(lines.every((line) => line.endsWith('\n') && !line.slice(0, -1).includes('\n'))).toBe(
      true,
    );

    const folded = foldEffectJournalLines(lines.join(''));
    expect(folded.version).toBe(1);
    expect(folded.entries['k1']?.status).toBe('committed');
    expect(folded.entries['k1']?.output).toEqual({ ok: true });
    expect(folded.steps['s1']).toEqual({ first: true });
    expect(Object.hasOwn(folded.steps, 's-undef')).toBe(true);
    expect(folded.steps['s-undef']).toBeUndefined();
  });

  test('tolerates truncated trailing JSON line but rejects mid-file corruption or invalid schemas', () => {
    const validLine = serializeEffectEvent({
      kind: 'entry',
      entry: makeEntry('k1', 'in_flight'),
    });
    const withTruncatedTail = `${validLine}{"kind":"entry","entry":{"key":"k2","sta`;
    const recovered = foldEffectJournalLines(withTruncatedTail, 'test.jsonl');
    expect(Object.keys(recovered.entries)).toEqual(['k1']);
    expect(recovered.entries['k1']?.status).toBe('in_flight');

    const emptyRecovered = foldEffectJournalLines('{"partial":', 'test.jsonl');
    expect(emptyRecovered).toEqual({ version: 1, entries: {}, steps: {} });

    const midFileCorrupt = `${validLine}{"broken"\n${validLine}`;
    expect(() => foldEffectJournalLines(midFileCorrupt, 'test.jsonl')).toThrow(
      /Invalid effect journal/,
    );

    const invalidSchema = `${JSON.stringify({ version: 9 })}\n`;
    expect(() => foldEffectJournalLines(invalidSchema, 'test.jsonl')).toThrow(
      /Invalid effect journal/,
    );

    const invalidEntry = `${JSON.stringify({ kind: 'entry', entry: { key: 'k1', status: 'bogus' } })}\n`;
    expect(() => foldEffectJournalLines(invalidEntry, 'test.jsonl')).toThrow(
      /Invalid effect journal/,
    );
  });
  test('rejects terminated malformed records and safely folds prototype-named keys', () => {
    expect(() => foldEffectJournalLines('{"broken":\n')).toThrow(/Invalid effect journal/);
    const folded = foldEffectJournalLines(
      serializeEffectEvent({ kind: 'step', key: '__proto__', value: 42 }),
    );
    expect(Object.hasOwn(folded.steps, '__proto__')).toBe(true);
    expect(folded.steps['__proto__']).toBe(42);
  });
});
