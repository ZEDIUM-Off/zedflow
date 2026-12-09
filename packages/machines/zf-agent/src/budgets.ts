import type { ModelUsage } from '@zf/kit';
import type { AgentContext, AgentStopReason, AgentUsage } from './config.ts';

export const accumulateAgentUsage = (usage: AgentUsage, next: ModelUsage): AgentUsage => ({
  inputTokens: usage.inputTokens + next.inputTokens,
  outputTokens: usage.outputTokens + next.outputTokens,
  totalTokens: usage.totalTokens + next.totalTokens,
  costUsd: usage.costUsd + next.costUsd,
});
export const isBudgetExceeded = (context: AgentContext): boolean =>
  (context.maxTokens !== null && context.usage.totalTokens >= context.maxTokens) ||
  (context.maxCostUsd !== null && context.usage.costUsd >= context.maxCostUsd);

export const agentLimitReason = (context: AgentContext): AgentStopReason | null => {
  if (isBudgetExceeded(context)) {
    return 'budget_exceeded';
  }
  return context.modelCalls >= context.maxTurns ? 'max_turns' : null;
};
