import type { ModelReference, ModelCatalog } from '@zf/ai';
import {
  modelRefSchema,
  modelCatalogSchema,
  modelSelectionSchema,
  parseWithSchema,
  type ThinkingLevel,
  thinkingLevelSchema,
} from '@zf/config';
import type {
  CodeCallOptions,
  AssembledRequest,
  ModelToolCall,
  RequestMessage,
  RequestToolSpec,
} from '@zf/kit';
import type { ZedflowTool } from '@zf/tools';
import { z } from 'zod';

export type { ModelReference, ThinkingLevel };
export { thinkingLevelSchema };
export const agentModelRefSchema = z.union([z.string().min(1), modelRefSchema]);
export const agentConfigSchema = z
  .object({
    model: agentModelRefSchema.default('anthropic/claude-sonnet-4-6'),
    defaultModel: agentModelRefSchema.optional(),
    modelCatalog: modelCatalogSchema.optional(),
    modelSelection: modelSelectionSchema.default('selectable'),
    thinking: thinkingLevelSchema.default('off'),
    systemPrompt: z.string().default(''),
    maxTurns: z.number().int().positive().default(12),
    maxTokens: z.number().int().positive().optional(),
    maxCostUsd: z.number().finite().positive().optional(),
    autoStop: z.boolean().default(false),
    compactionThresholdChars: z.number().int().positive().default(64_000),
  })
  .strict();
export type AgentConfig = z.output<typeof agentConfigSchema>;
export type AgentConfigInput = z.input<typeof agentConfigSchema>;
export const parseAgentConfig = (input: unknown): AgentConfig =>
  parseWithSchema(agentConfigSchema, withDefaultModel(input));
const withDefaultModel = (input: unknown): unknown => {
  if (typeof input !== 'object' || input === null || !('defaultModel' in input)) {
    return input;
  }
  return 'model' in input && input.model !== undefined
    ? input
    : { ...input, model: input.defaultModel };
};
export const defaultAgentConfig: Readonly<AgentConfig> = Object.freeze(parseAgentConfig({}));

export interface AgentConfigureInput extends AgentConfigInput, Omit<CodeCallOptions, 'tools'> {
  /** Runtime-only host catalog. It is never placed in persisted context. */
  readonly catalog?: ModelCatalog;
  readonly tools?: readonly ZedflowTool[];
  readonly buildRequest?: (context: AgentContext) => AssembledRequest;
}
export interface AgentInput extends AgentConfigInput {
  readonly tools?: readonly ZedflowTool[];
  readonly prompt?: string;
  readonly messages?: readonly RequestMessage[];
}
export interface AgentUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly costUsd: number;
}
export type AgentStopReason =
  | 'error'
  | 'completed'
  | 'auto_stopped'
  | 'max_turns'
  | 'budget_exceeded'
  | 'stopped';
export interface AgentContext {
  readonly model: ModelReference;
  readonly modelSelection?: AgentConfig['modelSelection'];
  readonly modelCatalog?: AgentConfig['modelCatalog'];
  readonly thinking: ThinkingLevel;
  readonly systemPrompt: string;
  readonly revision?: string | null;
  readonly toolSpecs: readonly RequestToolSpec[];
  /** Cumulative model-call limit, including tool and steering iterations. */
  readonly maxTurns: number;
  readonly modelCalls: number;
  readonly initialPrompt: string | null;
  readonly maxTokens: number | null;
  readonly maxCostUsd: number | null;
  readonly autoStop: boolean;
  readonly compactionThresholdChars: number;
  readonly messages: readonly RequestMessage[];
  readonly pendingToolCalls: readonly ModelToolCall[];
  readonly queuedSteering: readonly string[];
  readonly turnCount: number;
  readonly toolCallsExecuted: number;
  readonly lastExecution?: {
    readonly ordinal: number;
    readonly ok: boolean;
    readonly durationMs: number;
  } | null;
  readonly lastReply: string;
  readonly lastError: string | null;
  readonly usage: AgentUsage;
  readonly stopReason: AgentStopReason;
}
export interface AgentOutput {
  readonly revision?: string;
  readonly lastError?: string | null;
  readonly turnCount: number;
  readonly lastReply: string;
  readonly messages: readonly RequestMessage[];
  readonly toolCallsExecuted: number;
  readonly usage: AgentUsage;
  readonly stopReason: AgentStopReason;
}
export type AgentEvent =
  | { readonly type: 'PROMPT'; readonly text: string }
  | { readonly type: 'STEER'; readonly text: string }
  | { readonly type: 'SET_MODEL'; readonly model: ModelReference }
  | { readonly type: 'SET_THINKING'; readonly thinking: ThinkingLevel }
  | { readonly type: 'SET_TOOLS'; readonly tools: readonly ZedflowTool[] }
  | { readonly type: 'CANCEL' }
  | { readonly type: 'RESET' }
  | { readonly type: 'STOP' };
