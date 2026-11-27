import type { ModelReference } from '@zf/ai';
import {
  modelRefSchema,
  type ThinkingLevel,
  thinkingLevelSchema as configThinkingLevelSchema,
} from '@zf/config';
import type { ModelToolCall, RequestMessage, RequestToolSpec } from '@zf/kit';
import { z } from 'zod';

export type { ModelReference, ThinkingLevel };

export const thinkingLevelSchema = configThinkingLevelSchema;

export const agentModelRefSchema = z.union([z.string().min(1), modelRefSchema]);

export const agentConfigSchema = z
  .object({
    model: agentModelRefSchema,
    thinking: thinkingLevelSchema.default('off'),
    systemPrompt: z.string().optional(),
    tools: z.array(z.string().min(1)).default(['coding']),
    maxSteps: z.number().int().positive().default(12),
    maxContextChars: z.number().int().positive().default(64_000),
  })
  .strict();

export type AgentConfig = z.output<typeof agentConfigSchema>;
export type AgentConfigInput = z.input<typeof agentConfigSchema>;

export const parseAgentConfig = (input: unknown): AgentConfig => agentConfigSchema.parse(input);

export interface AgentInput {
  readonly model: ModelReference;
  readonly thinking?: ThinkingLevel;
  readonly systemPrompt?: string;
  readonly tools?: readonly string[];
  readonly toolSpecs?: readonly RequestToolSpec[];
  readonly maxSteps?: number;
  readonly maxContextChars?: number;
  readonly messages?: readonly RequestMessage[];
}

export interface AgentContext {
  readonly model: ModelReference;
  readonly thinking: ThinkingLevel;
  readonly systemPrompt: string;
  readonly tools: readonly string[];
  readonly toolSpecs: readonly RequestToolSpec[];
  readonly maxSteps: number;
  readonly maxContextChars: number;
  readonly messages: readonly RequestMessage[];
  readonly pendingToolCalls: readonly ModelToolCall[];
  readonly queuedSteering: readonly string[];
  readonly turnStep: number;
  readonly turnCount: number;
  readonly toolCallsExecuted: number;
  readonly lastReply: string;
  readonly lastError: string | null;
}

export interface AgentOutput {
  readonly turnCount: number;
  readonly lastReply: string;
  readonly messages: readonly RequestMessage[];
  readonly toolCallsExecuted: number;
}

export type AgentEvent =
  | { readonly type: 'PROMPT'; readonly text: string }
  | { readonly type: 'STEER'; readonly text: string }
  | { readonly type: 'SET_MODEL'; readonly model: ModelReference }
  | { readonly type: 'SET_THINKING'; readonly thinking: ThinkingLevel }
  | { readonly type: 'SET_TOOLS'; readonly tools: readonly string[] }
  | { readonly type: 'CANCEL' }
  | { readonly type: 'RESET' }
  | { readonly type: 'STOP' };
