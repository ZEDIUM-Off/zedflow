import type { RequestMessage, RequestToolSpec } from '@zf/kit';
import {
  type ThinkingLevel,
  thinkingLevelSchema,
  type TurnModelRef,
  turnModelRefSchema,
} from '@zf/machine-agent-turn';
import { z } from 'zod';

export const agentConfigSchema = z
  .object({
    model: turnModelRefSchema,
    thinking: thinkingLevelSchema.default('off'),
    systemPrompt: z.string().optional(),
    tools: z.array(z.string().min(1)).default(['coding']),
    maxStepsPerTurn: z.number().int().positive().default(12),
    maxContextChars: z.number().int().positive().default(64_000),
  })
  .strict();

export type AgentConfig = z.output<typeof agentConfigSchema>;
export type AgentConfigInput = z.input<typeof agentConfigSchema>;

export const parseAgentConfig = (input: unknown): AgentConfig => agentConfigSchema.parse(input);

export interface AgentInput {
  readonly model: TurnModelRef;
  readonly thinking?: ThinkingLevel;
  readonly systemPrompt?: string;
  readonly tools?: readonly string[];
  readonly toolSpecs?: readonly RequestToolSpec[];
  readonly maxStepsPerTurn?: number;
  readonly maxContextChars?: number;
  readonly messages?: readonly RequestMessage[];
}

export interface AgentContext {
  readonly model: TurnModelRef;
  readonly thinking: ThinkingLevel;
  readonly systemPrompt: string;
  readonly tools: readonly string[];
  readonly toolSpecs: readonly RequestToolSpec[];
  readonly maxStepsPerTurn: number;
  readonly maxContextChars: number;
  readonly messages: readonly RequestMessage[];
  readonly queuedSteering: readonly string[];
  readonly turnCount: number;
  readonly lastReply: string;
  readonly lastError: string | null;
}

export interface AgentOutput {
  readonly turnCount: number;
  readonly lastReply: string;
  readonly messages: readonly RequestMessage[];
}

export type AgentEvent =
  | { readonly type: 'PROMPT'; readonly text: string }
  | { readonly type: 'STEER'; readonly text: string }
  | { readonly type: 'SET_MODEL'; readonly model: TurnModelRef }
  | { readonly type: 'SET_THINKING'; readonly thinking: ThinkingLevel }
  | { readonly type: 'SET_TOOLS'; readonly tools: readonly string[] }
  | { readonly type: 'CANCEL' }
  | { readonly type: 'RESET' }
  | { readonly type: 'STOP' };
