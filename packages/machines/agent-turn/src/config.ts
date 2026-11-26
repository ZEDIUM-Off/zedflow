import type { ModelToolCall, RequestMessage, RequestToolSpec } from '@zf/kit';
import { z } from 'zod';

export const thinkingLevelSchema = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh']);

export type ThinkingLevel = z.output<typeof thinkingLevelSchema>;

export const turnModelRefSchema = z
  .object({
    provider: z.string().min(1),
    id: z.string().min(1),
  })
  .strict();

export type TurnModelRef = z.output<typeof turnModelRefSchema>;

export const agentTurnConfigSchema = z
  .object({
    model: turnModelRefSchema,
    thinking: thinkingLevelSchema.optional(),
    systemPrompt: z.string().optional(),
    tools: z.array(z.string().min(1)).optional(),
    maxSteps: z.number().int().positive().default(8),
    maxChars: z.number().int().positive().optional(),
  })
  .strict();

export type AgentTurnConfig = z.output<typeof agentTurnConfigSchema>;
export type AgentTurnConfigInput = z.input<typeof agentTurnConfigSchema>;

export const parseAgentTurnConfig = (input: unknown): AgentTurnConfig =>
  agentTurnConfigSchema.parse(input);

export interface AgentTurnInput {
  readonly model: TurnModelRef;
  readonly messages?: readonly RequestMessage[];
  readonly prompt?: string;
  readonly thinking?: ThinkingLevel;
  readonly systemPrompt?: string;
  readonly tools?: readonly string[];
  readonly toolSpecs?: readonly RequestToolSpec[];
  readonly maxSteps?: number;
  readonly maxChars?: number;
}

export interface AgentTurnContext {
  readonly model: TurnModelRef;
  readonly thinking: ThinkingLevel;
  readonly systemPrompt: string;
  readonly tools: readonly string[];
  readonly toolSpecs: readonly RequestToolSpec[];
  readonly maxSteps: number;
  readonly maxChars: number | null;
  readonly messages: readonly RequestMessage[];
  readonly pendingToolCalls: readonly ModelToolCall[];
  readonly step: number;
  readonly toolCallsExecuted: number;
  readonly reply: string;
  readonly error: string | null;
  readonly steeringPrompts: readonly string[];
}

export interface AgentTurnDoneOutput {
  readonly status: 'done';
  readonly reply: string;
  readonly messages: readonly RequestMessage[];
  readonly steps: number;
  readonly toolCallsExecuted: number;
}

export interface AgentTurnFailedOutput {
  readonly status: 'failed';
  readonly error: string;
  readonly messages: readonly RequestMessage[];
  readonly steps: number;
}

export interface AgentTurnCancelledOutput {
  readonly status: 'cancelled';
  readonly messages: readonly RequestMessage[];
  readonly steps: number;
}

export type AgentTurnOutput =
  | AgentTurnDoneOutput
  | AgentTurnFailedOutput
  | AgentTurnCancelledOutput;

export type AgentTurnEvent =
  | { readonly type: 'CANCEL' }
  | { readonly type: 'STEER'; readonly text: string };
