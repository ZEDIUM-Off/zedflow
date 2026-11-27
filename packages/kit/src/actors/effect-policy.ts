import type { ToolRegistry, ToolReplayPolicy } from '@zf/tools';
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
  readonly formatInterrupted?: (context: KitEffectInterruptionContext) => unknown;
}

export type KitEffectPolicyResolver = (actor: AnyActor) => KitEffectPolicyResolution | undefined;

interface ToolCallMeta {
  readonly toolCallId: string;
  readonly name: string;
}

const SAFE_LOGIC_IDS = new Set<string>(['modelCall', 'classifyCall', 'imageCall']);

const readLogicId = (actor: AnyActor): string | undefined => {
  if (!('logic' in actor)) {
    return undefined;
  }
  const logic: unknown = (actor as { readonly logic?: unknown }).logic;
  if (typeof logic === 'object' && logic !== null && 'id' in logic) {
    return typeof logic.id === 'string' ? logic.id : undefined;
  }
  return undefined;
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

export const createKitEffectPolicyResolver =
  (registry?: ToolRegistry): KitEffectPolicyResolver =>
  (actor: AnyActor): KitEffectPolicyResolution | undefined => {
    const logicId = readLogicId(actor);
    if (logicId !== undefined && SAFE_LOGIC_IDS.has(logicId)) {
      return { policy: 'safe' };
    }
    if (logicId === 'toolCall') {
      const meta = extractToolCallMeta(actor);
      const policy = registry?.getReplayPolicy(meta.name) ?? 'unsafe';
      return {
        policy,
        formatInterrupted: (context): ToolCallResult => formatInterruptedToolResult(meta, context),
      };
    }
    return undefined;
  };
