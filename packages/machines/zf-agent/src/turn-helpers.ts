import {
  HistoryElement,
  type ModelCallInput,
  type ModelCallResult,
  RequestAssembler,
  type RequestMessage,
  SystemPromptElement,
  type CodeCallInput,
  SkillsElement,
  codemodeSpec,
  type Skill,
  type ToolCallResult,
} from '@zf/kit';
import type { AgentConfigureInput, AgentContext } from './config.ts';

export const buildAgentModelCallInput = (
  context: AgentContext,
  buildRequest?: AgentConfigureInput['buildRequest'],
  skills: readonly Skill[] = [],
): ModelCallInput => {
  const request =
    buildRequest?.(context) ??
    new RequestAssembler([
      new SystemPromptElement(context.systemPrompt, 'system'),
      new HistoryElement(context.messages, 'history'),
    ]).assemble();
  const additions = new RequestAssembler([
    new SkillsElement(skills),
    {
      id: 'codemode',
      section: 'tools',
      render: (draft) => ({ ...draft, tools: [codemodeSpec] }),
    },
  ]).assemble();
  return {
    modelRef: context.model,
    thinkingLevel: context.thinking,
    request: {
      ...request,
      systemPrompt: [request.systemPrompt, additions.systemPrompt].filter(Boolean).join('\n\n'),
      tools: additions.tools,
      provenance: [
        ...request.provenance.filter((p) => p.section !== 'tools'),
        ...additions.provenance,
      ],
    },
  };
};

export const selectNextAgentToolCall = (context: AgentContext): CodeCallInput => {
  const call = context.pendingToolCalls[0] ?? { id: 'unknown', name: 'unknown', arguments: {} };
  const allowlist = context.toolSpecs.map((tool) => tool.name);
  return {
    ...(context.modelCatalog ? { modelCatalog: context.modelCatalog } : {}),
    toolCallId: call.id,
    name: call.name,
    arguments: call.arguments,
    allowlist,
    specs: context.toolSpecs,
    ...(context.revision ? { revision: context.revision } : {}),
    budget: {
      tokens: context.maxTokens === null ? null : context.maxTokens - context.usage.totalTokens,
      cost: context.maxCostUsd === null ? null : context.maxCostUsd - context.usage.costUsd,
      calls: context.maxTurns - context.modelCalls,
    },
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
