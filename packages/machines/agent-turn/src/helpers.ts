import {
  type AssembledRequest,
  compactMessages,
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
import type { AgentTurnContext, AgentTurnInput } from './config.ts';

const initialTurnMessages = (input: AgentTurnInput): readonly RequestMessage[] => {
  const base: RequestMessage[] = [...(input.messages ?? [])];
  if (input.prompt !== undefined && input.prompt.length > 0) {
    base.push({ role: 'user', content: input.prompt, timestamp: Date.now() });
  }
  return base;
};

export const resolveToolNames = (tools: readonly string[]): readonly string[] => {
  const seen = new Set<string>();
  const resolved: string[] = [];
  for (const name of tools) {
    const expanded =
      name === 'coding' || name === 'readonly' || name === 'all'
        ? getPresetToolNames(name as BuiltinToolPreset)
        : [name];
    for (const item of expanded) {
      if (!seen.has(item)) {
        seen.add(item);
        resolved.push(item);
      }
    }
  }
  return resolved;
};

export const createInitialTurnContext = (input: AgentTurnInput): AgentTurnContext => ({
  model: { provider: input.model.provider, id: input.model.id },
  thinking: input.thinking ?? 'off',
  systemPrompt: input.systemPrompt ?? '',
  tools: [...(input.tools ?? [])],
  toolSpecs: [...(input.toolSpecs ?? [])],
  maxSteps: input.maxSteps ?? 8,
  maxChars: input.maxChars ?? null,
  messages: initialTurnMessages(input),
  pendingToolCalls: [],
  step: 0,
  toolCallsExecuted: 0,
  reply: '',
  error: null,
  steeringPrompts: [],
});

export const buildTurnRequest = (context: AgentTurnContext): AssembledRequest => {
  const messages =
    context.maxChars !== null
      ? compactMessages(context.messages, { maxChars: context.maxChars, preserveRecent: 2 })
          .messages
      : context.messages;
  const specs: readonly RequestToolSpec[] =
    context.toolSpecs.length > 0
      ? context.toolSpecs
      : resolveToolNames(context.tools).map((name) => ({
          name,
          description: `Tool ${name}`,
          parameters: {},
        }));
  return new RequestAssembler([
    new SystemPromptElement(context.systemPrompt, 'system'),
    new ToolListElement(specs, 'tools'),
    new HistoryElement(messages, 'history'),
  ]).assemble();
};

export const buildModelCallInput = (context: AgentTurnContext): ModelCallInput => ({
  modelRef: context.model,
  request: buildTurnRequest(context),
  thinkingLevel: context.thinking,
});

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

export const appendToolResultMessage = (
  messages: readonly RequestMessage[],
  result: ToolCallResult,
): readonly RequestMessage[] => [
  ...messages,
  {
    role: 'toolResult',
    toolCallId: result.toolCallId,
    toolName: result.name,
    content: result.ok ? result.text : (result.error ?? 'Tool execution failed'),
    isError: !result.ok,
    timestamp: Date.now(),
  },
];

export const selectNextToolCall = (context: AgentTurnContext): ToolCallInput => {
  const call = context.pendingToolCalls[0];
  const allowlist = resolveToolNames(context.tools);
  return {
    toolCallId: call?.id ?? 'missing',
    name: call?.name ?? 'missing',
    arguments: call?.arguments ?? {},
    ...(allowlist.length > 0 ? { allowlist } : {}),
  };
};
