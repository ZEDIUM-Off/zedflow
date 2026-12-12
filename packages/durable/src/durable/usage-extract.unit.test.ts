import { describe, expect, test } from 'vite-plus/test';
import { extractSelfUsage } from './usage-extract.ts';

describe('extractSelfUsage', () => {
  test('copies valid context.usage and rejects missing or invalid values', () => {
    const usage = { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.04 };
    expect(extractSelfUsage({ context: { usage } })).toEqual(usage);
    expect(extractSelfUsage({ context: { usage } })).not.toBe(usage);
    expect(extractSelfUsage({ context: { usage: { ...usage, secret: 'not public' } } })).toEqual(
      usage,
    );
    for (const snapshot of [
      null,
      {},
      { context: null },
      { context: {} },
      { context: { usage: { ...usage, costUsd: -1 } } },
    ]) {
      expect(extractSelfUsage(snapshot)).toBeUndefined();
    }
  });
});
