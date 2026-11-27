import type { ModelReference } from '@zf/ai';
import type { ThinkingLevel } from '@zf/config';
import { RequestAssembler } from '../request/assemble.ts';
import { HistoryElement } from '../request/history-element.ts';
import type { ModelToolCall, RequestMessage, RequestToolSpec } from '../request/pi-primitives.ts';
import { SystemPromptElement } from '../request/system-prompt-element.ts';
import { ToolListElement } from '../request/tool-list-element.ts';
import type { ModelCallInput, ModelCallResult, ToolCallInput, ToolCallResult } from './types.ts';

export interface AgentTurnInput {
  readonly modelRef: ModelReference;
  readonly messages: readonly RequestMessage[];
  readonly systemPrompt?: string;
  readonly tools?: readonly RequestToolSpec[];
  readonly thinkingLevel?: ThinkingLevel;
  readonly maxSteps?: number;
  readonly temperature?: number;
  readonly maxTokens?: number;
}

export interface AgentTurnContext {
  readonly modelRef: ModelReference;
  readonly systemPrompt: string;
  readonly tools: readonly RequestToolSpec[];
  readonly thinkingLevel: ThinkingLevel;
  readonly maxSteps: number;
  readonly temperature: number | null;
  readonly maxTokens: number | null;
  readonly messages: readonly RequestMessage[];
  readonly pendingToolCalls: readonly ModelToolCall[];
  readonly step: number;
  readonly toolCallsExecuted: number;
  readonly reply: string;
  readonly error: string | null;
  readonly steeringPrompts: readonly string[];
}

export type AgentTurnEvent =
  | { readonly type: 'CANCEL' }
  | { readonly type: 'STEER'; readonly text: string };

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

const DEFAULT_MAX_STEPS = 8;

export const createInitialTurnContext = (input: AgentTurnInput): AgentTurnContext => ({
  modelRef: input.modelRef,
  systemPrompt: input.systemPrompt ?? '',
  tools: [...(input.tools ?? [])],
  thinkingLevel: input.thinkingLevel ?? 'off',
  maxSteps: input.maxSteps ?? DEFAULT_MAX_STEPS,
  temperature: input.temperature ?? null,
  maxTokens: input.maxTokens ?? null,
  messages: [...input.messages],
  pendingToolCalls: [],
  step: 0,
  toolCallsExecuted: 0,
  reply: '',
  error: null,
  steeringPrompts: [],
});

export const buildTurnModelCallInput = (context: AgentTurnContext): ModelCallInput => {
  const request = new RequestAssembler([
    new SystemPromptElement(context.systemPrompt, 'system'),
    new ToolListElement(context.tools, 'tools'),
    new HistoryElement(context.messages, 'history'),
  ]).assemble();
  return {
    modelRef: context.modelRef,
    request,
    thinkingLevel: context.thinkingLevel,
    ...(context.temperature !== null ? { temperature: context.temperature } : {}),
    ...(context.maxTokens !== null ? { maxTokens: context.maxTokens } : {}),
  };
};

export const selectNextTurnToolCall = (context: AgentTurnContext): ToolCallInput => {
  const call = context.pendingToolCalls[0];
  return {
    toolCallId: call?.id ?? 'unknown',
    name: call?.name ?? 'unknown',
    arguments: call?.arguments ?? {},
  };
};

export const appendAssistantMessage = (
  messages: readonly RequestMessage[],
  result: ModelCallResult,
): readonly RequestMessage[] => [
  ...messages,
  {
    role: 'assistant',
    content: result.text,
    ...(result.thinking.length > 0 ? { thinking: result.thinking } : {}),
    ...(result.toolCalls.length > 0 ? { toolCalls: result.toolCalls } : {}),
    timestamp: Date.now(),
  },
];

export const formatToolResultContent = (result: ToolCallResult): string => {
  if (result.ok) {
    return result.text;
  }
  const message = result.error ?? `Tool "${result.name}" ${result.outcome}`;
  if (result.text.length > 0 && result.text !== message) {
    return `${message}\n\nPartial output:\n${result.text}`;
  }
  return message;
};

export const appendToolResultMessage = (
  messages: readonly RequestMessage[],
  result: ToolCallResult,
): readonly RequestMessage[] => [
  ...messages,
  {
    role: 'toolResult',
    toolCallId: result.toolCallId,
    toolName: result.name,
    content: formatToolResultContent(result),
    isError: !result.ok,
    timestamp: Date.now(),
  },
];

export const appendSteeringMessages = (
  messages: readonly RequestMessage[],
  prompts: readonly string[],
): readonly RequestMessage[] =>
  prompts.length === 0
    ? messages
    : [
        ...messages,
        ...prompts.map((content) => ({
          role: 'user' as const,
          content,
          timestamp: Date.now(),
        })),
      ];
