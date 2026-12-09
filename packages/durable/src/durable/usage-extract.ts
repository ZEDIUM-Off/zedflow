import { type RunUsageSummary, isRunUsageSummary } from '../backends/contract.ts';

export const extractSelfUsage = (snapshot: unknown): RunUsageSummary | undefined => {
  if (typeof snapshot !== 'object' || snapshot === null || !('context' in snapshot)) {
    return undefined;
  }
  const context = snapshot.context;
  if (typeof context !== 'object' || context === null || !('usage' in context)) {
    return undefined;
  }
  return isRunUsageSummary(context.usage) ? { ...context.usage } : undefined;
};
