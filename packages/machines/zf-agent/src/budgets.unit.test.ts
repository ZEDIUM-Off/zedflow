import { describe, expect, test } from 'vite-plus/test';
import { accumulateAgentUsage, agentLimitReason, isBudgetExceeded } from './budgets.ts';
import { createInitialAgentContext } from './helpers.ts';

describe('agent budgets', () => {
  test('accumulates native model usage without recomputing totals or double counting caches', () => {
    expect(
      accumulateAgentUsage(
        { inputTokens: 2, outputTokens: 3, totalTokens: 12, costUsd: 0.1 },
        {
          inputTokens: 10,
          outputTokens: 5,
          cacheRead: 7,
          cacheWrite: 8,
          totalTokens: 30,
          costUsd: 0.2,
        },
      ),
    ).toEqual({ inputTokens: 12, outputTokens: 8, totalTokens: 42, costUsd: 0.1 + 0.2 });
  });
  test('enforces inclusive token and cost limits and prioritizes budgets over model-call limits', () => {
    const ctx = createInitialAgentContext();
    expect(isBudgetExceeded(ctx)).toBe(false);
    expect(agentLimitReason(ctx)).toBeNull();
    expect(agentLimitReason({ ...ctx, modelCalls: 12 })).toBe('max_turns');
    expect(
      agentLimitReason({
        ...ctx,
        maxTokens: 10,
        modelCalls: 12,
        usage: { ...ctx.usage, totalTokens: 10 },
      }),
    ).toBe('budget_exceeded');
    expect(
      isBudgetExceeded({ ...ctx, maxCostUsd: 0.2, usage: { ...ctx.usage, costUsd: 0.2 } }),
    ).toBe(true);
    expect(
      isBudgetExceeded({ ...ctx, maxCostUsd: 0.2, usage: { ...ctx.usage, costUsd: 0.1 } }),
    ).toBe(false);
  });
});
