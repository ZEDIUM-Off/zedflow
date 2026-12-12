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
const displayName = (name: string): string => {
  const prefix = '__zf_sdk_';
  if (!name.startsWith(prefix)) {
    return name.replace(/^__kit_|^__machine_/, '');
  }
  const path = JSON.parse(Buffer.from(name.slice(prefix.length), 'hex').toString()) as string[];
  return path.join('.');
};
const exhausted = 'Model budget exhausted';
export const reserve =
  ({
    input: { budget },
    usage,
    calls,
  }: CodeContext): NonNullable<CodeExecutionOptions['onIssue']> =>
  ({ name, id }) => {
    calls.push({ name: displayName(name), status: 'cancelled', durationMs: 0 });
    if (!name.startsWith('__kit_')) {
      return;
    }
    const total = [...usage.values()].reduce(
      (sum, item) => ({ tokens: sum.tokens + item.totalTokens, cost: sum.cost + item.costUsd }),
      { tokens: 0, cost: 0 },
    );
    if (
      budget &&
      (usage.size >= budget.calls ||
        total.tokens >= (budget.tokens ?? Infinity) ||
        total.cost >= (budget.cost ?? Infinity))
    ) {
      return;
    }
    usage.set(id, emptyUsage);
  };

export const dispatch =
  (ctx: CodeContext, env: Environment): CodeExecutionOptions['execute'] =>
  async (call, signal) => {
    const effect = env.effects.get(call.name);
    if (!effect) {
      return invokeTool(ctx, call, signal);
    }
    if (call.name.startsWith('__kit_') && !ctx.usage.has(call.id)) {
      throw new SafeExecutionError(exhausted);
    }
    return effect.execute(call.args, { signal });
  };

export const observe =
  (ctx: CodeContext): NonNullable<CodeExecutionOptions['onDelivery']> =>
  (call, outcome, durationMs) => {
    ctx.calls[call.id - 1] = {
      name: displayName(call.name),
      status: outcome.ok ? 'ok' : 'error',
      durationMs,
    };
    if (!call.name.startsWith('__kit_')) {
      return;
    }
    if (outcome.ok) {
      ctx.usage.set(call.id, readUsage(outcome.value));
    } else if (outcome.message !== exhausted) {
      ctx.usage.set(call.id, emptyUsage);
    }
  };
const readUsage = (value: unknown): ModelUsage =>
  value && typeof value === 'object' && 'usage' in value && value.usage
    ? (value.usage as ModelUsage)
    : emptyUsage;
