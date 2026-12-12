import { readActorReplayPolicy } from '@zf/config';
import type { ZedflowTool, ToolReplayPolicy } from '@zf/tools';
import type { AnyActor } from 'xstate';
import type { ToolCallResult } from './types.ts';

export type KitEffectInterruptionReason = 'interrupted' | 'restart_limit';

export interface KitEffectInterruptionContext {
  readonly actor: AnyActor;
  readonly effectKey: string;
  readonly reason: KitEffectInterruptionReason;
  readonly attempts: number;
  readonly partialOutput: string;
}

export interface KitEffectPolicyResolution {
  readonly policy: ToolReplayPolicy;
  readonly formatResumed?: (output: unknown, partialOutput: string) => unknown;
  readonly formatInterrupted?: (context: KitEffectInterruptionContext) => unknown;
}

export type KitEffectPolicyResolver = (actor: AnyActor) => KitEffectPolicyResolution | undefined;

interface ToolCallMeta {
  readonly toolCallId: string;
  readonly name: string;
}

const hasActorId = (actor: AnyActor, id: string): boolean => {
  if (!('logic' in actor)) {
    return false;
  }
  const logic: unknown = (actor as { readonly logic?: unknown }).logic;
  return typeof logic === 'object' && logic !== null && 'id' in logic && logic.id === id;
};

const readNonEmptyString = (record: Record<string, unknown>, key: string): string => {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : 'unknown';
};

const extractToolCallMeta = (actor: AnyActor): ToolCallMeta => {
  const snapshot: unknown = actor.getSnapshot();
  if (typeof snapshot !== 'object' || snapshot === null || !('input' in snapshot)) {
    return { toolCallId: 'unknown', name: 'unknown' };
  }
  const input: unknown = snapshot.input;
  if (typeof input !== 'object' || input === null) {
    return { toolCallId: 'unknown', name: 'unknown' };
  }
  const record = input as Record<string, unknown>;
  return {
    toolCallId: readNonEmptyString(record, 'toolCallId'),
    name: readNonEmptyString(record, 'name'),
  };
};

const formatInterruptedToolResult = (
  meta: ToolCallMeta,
  context: KitEffectInterruptionContext,
): ToolCallResult => ({
  toolCallId: meta.toolCallId,
  name: meta.name,
  ok: false,
  outcome: context.reason,
  text: context.partialOutput,
  error:
    context.reason === 'restart_limit'
      ? `Tool "${meta.name}" reached restart limit (${String(context.attempts)} attempts).`
      : `Tool "${meta.name}" was interrupted by a restart and may have partially run.`,
  durationMs: 0,
});

const withPartial = (output: unknown, partialOutput: string): unknown =>
  partialOutput &&
  typeof output === 'object' &&
  output !== null &&
  'ok' in output &&
  output.ok === false
    ? { ...output, text: partialOutput }
    : output;

export const createKitEffectPolicyResolver = (
  tools: readonly ZedflowTool[] = [],
): KitEffectPolicyResolver => {
  const policies = new Map(tools.map((tool) => [tool.name, tool.replay]));
  return (actor: AnyActor): KitEffectPolicyResolution | undefined => {
    const declared = readActorReplayPolicy(actor);
    if (declared === 'safe' && hasActorId(actor, 'codeCall')) {
      const meta = extractToolCallMeta(actor);
      return {
        policy: declared,
        formatResumed: withPartial,
        formatInterrupted: (context) => formatInterruptedToolResult(meta, context),
      };
    }
    if (declared !== undefined) {
      return { policy: declared };
    }
    if (hasActorId(actor, 'toolCall')) {
      const meta = extractToolCallMeta(actor);
      const policy = policies.get(meta.name) ?? 'unsafe';
      return {
        policy,
        formatInterrupted: (context): ToolCallResult => formatInterruptedToolResult(meta, context),
      };
    }
    return undefined;
  };
};
