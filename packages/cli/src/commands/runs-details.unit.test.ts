import { describe, expect, test } from 'vite-plus/test';
import { parseTraceLines, readSnapshotFields, summarizeEffects } from './runs-details.ts';

describe('run details', () => {
  test('handles absent checkpoints, effects and malformed trace lines', () => {
    expect(readSnapshotFields(undefined)).toEqual({ status: 'unknown', value: null });
    expect(summarizeEffects(undefined)).toEqual([]);
    expect(parseTraceLines(undefined)).toEqual([]);
    expect(parseTraceLines('\n{"seq":1}\nbroken\n{"seq":2}\n')).toEqual([{ seq: 1 }, { seq: 2 }]);
  });
});
