import {
  HistoryElement,
  type ModelCallInput,
  type ModelCallResult,
  RequestAssembler,
  type RequestMessage,
  SystemPromptElement,
  type ToolCallInput,
  type ToolCallResult,
} from '@zf/kit';
import type { AgentConfigureInput, AgentContext } from './config.ts';

export const buildAgentModelCallInput = (
  context: AgentContext,
  buildRequest?: AgentConfigureInput['buildRequest'],
): ModelCallInput => ({
  modelRef: context.model,
  thinkingLevel: context.thinking,
  request: buildRequest
    ? buildRequest(context)
    : new RequestAssembler([
        new SystemPromptElement(context.systemPrompt, 'system'),
        new HistoryElement(context.messages, 'history'),
        {
          id: 'tools',
          section: 'tools',
          render: (draft) => ({ ...draft, tools: [...context.toolSpecs] }),
        },
      ]).assemble(),
});

export const selectNextAgentToolCall = (context: AgentContext): ToolCallInput => {
  const call = context.pendingToolCalls[0];
  const allowlist = context.toolSpecs.map((tool) => tool.name);
  return {
    toolCallId: call?.id ?? 'unknown',
    name: call?.name ?? 'unknown',
    arguments: call?.arguments ?? {},
    allowlist,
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
