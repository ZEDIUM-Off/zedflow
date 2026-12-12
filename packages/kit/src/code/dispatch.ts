import { SafeExecutionError, type CodemodeHostCall, type CodeExecutionOptions } from '@zf/tools';
import { DirectToolExecutor } from '../actors/tool-call.ts';
import type { ModelUsage } from '../actors/types.ts';
import type { CodeContext } from './types.ts';
import type { Environment } from './environment.ts';

const invokeTool = async (
  ctx: CodeContext,
  call: CodemodeHostCall,
  signal: AbortSignal,
): Promise<unknown> => {
  const { input, options } = ctx;
  const executor = options.toolExecutor ?? new DirectToolExecutor({ tools: options.tools ?? [] });
  const toolCallId = `${input.toolCallId}:${call.id}`;
  const result = await executor.execute(
    {
      name: call.name,
      arguments: call.args as Record<string, unknown>,
      toolCallId,
      ...(input.allowlist ? { allowlist: input.allowlist } : {}),
    },
    {
      signal,
      idempotencyKey: `${ctx.attempt}:${call.id}`,
      memo: (key, value) => ctx.memo(`tool:${call.id}:${key}`, value),
      onOutput: ctx.output,
    },
  );
  if (!result.ok) {
    throw new SafeExecutionError(
      `[${result.outcome}] ${result.error ?? 'Tool failed'}\n${result.text}`,
    );
  }
  return result.output === undefined ? result.text : result.output;
};

const emptyUsage: ModelUsage = {
  costUsd: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
};
const reserveCall = ({ input: { budget }, usage }: CodeContext): number => {
  const total = usage.reduce(
    (sum, item) => ({ tokens: sum.tokens + item.totalTokens, cost: sum.cost + item.costUsd }),
    { tokens: 0, cost: 0 },
  );
  if (
    budget &&
    (usage.length >= budget.calls ||
      total.tokens >= (budget.tokens ?? Infinity) ||
      total.cost >= (budget.cost ?? Infinity))
  ) {
    throw new SafeExecutionError('Model budget exhausted');
  }
  return usage.push(emptyUsage) - 1;
};

export const dispatch =
  (ctx: CodeContext, env: Environment): CodeExecutionOptions['execute'] =>
  async (call, signal) => {
    const effect = env.effects.get(call.name);
    if (!effect) {
      return invokeTool(ctx, call, signal);
    }
    const index = call.name.startsWith('__kit_') ? reserveCall(ctx) : undefined;
    const value: unknown = await effect.execute(call.args, { signal });
    if (
      index !== undefined &&
      value &&
      typeof value === 'object' &&
      'usage' in value &&
      value.usage
    ) {
      ctx.usage[index] = value.usage as ModelUsage;
    }
    return value;
  };
