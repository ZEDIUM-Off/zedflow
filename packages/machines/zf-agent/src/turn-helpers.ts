import {
  HistoryElement,
  type ModelCallInput,
  type ModelCallResult,
  RequestAssembler,
  type RequestMessage,
  type RequestToolSpec,
  SystemPromptElement,
  type ToolCallInput,
  type ToolCallResult,
  ToolListElement,
} from '@zf/kit';
import { type BuiltinToolPreset, getPresetToolNames } from '@zf/tools';
import type { AgentContext } from './config.ts';

const expandToolEntry = (name: string): readonly string[] =>
  name === 'coding' || name === 'readonly' || name === 'all'
    ? getPresetToolNames(name as BuiltinToolPreset)
    : [name];

export const resolveToolNames = (tools: readonly string[]): readonly string[] => [
  ...new Set(tools.flatMap(expandToolEntry)),
];

export const buildAgentModelCallInput = (context: AgentContext): ModelCallInput => {
  const specs: readonly RequestToolSpec[] =
    context.toolSpecs.length > 0
      ? context.toolSpecs
      : resolveToolNames(context.tools).map((name) => ({
          name,
          description: `Tool ${name}`,
          parameters: {},
        }));
  const request = new RequestAssembler([
    new SystemPromptElement(context.systemPrompt, 'system'),
    new ToolListElement(specs, 'tools'),
    new HistoryElement(context.messages, 'history'),
  ]).assemble();
  return {
    modelRef: context.model,
    request,
    thinkingLevel: context.thinking,
  };
};

export const selectNextAgentToolCall = (context: AgentContext): ToolCallInput => {
  const call = context.pendingToolCalls[0];
  const allowlist = resolveToolNames(context.tools);
  return {
    toolCallId: call?.id ?? 'unknown',
    name: call?.name ?? 'unknown',
    arguments: call?.arguments ?? {},
    ...(allowlist.length > 0 ? { allowlist } : {}),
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
  const base = result.error ?? `Tool "${result.name}" ${result.outcome}`;
  const needsOutcome =
    (result.outcome === 'interrupted' || result.outcome === 'restart_limit') &&
    !base.toLowerCase().includes(result.outcome);
  const header = needsOutcome ? `[${result.outcome}] ${base}` : base;
  return result.text.length > 0 && result.text !== base
    ? `${header}\n\nPartial output:\n${result.text}`
    : header;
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
