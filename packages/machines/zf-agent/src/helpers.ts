import {
  compactMessages,
  estimateMessageChars,
  RequestAssembler,
  ToolListElement,
  type RequestMessage,
  type RequestToolSpec,
} from '@zf/kit';
import type { ZedflowTool } from '@zf/tools';
import { parseAgentConfig, type AgentContext, type AgentInput } from './config.ts';

export const normalizeAgentTools = (tools: readonly ZedflowTool[]): readonly RequestToolSpec[] =>
  new RequestAssembler([new ToolListElement(tools)]).assemble().tools;

export const resetAgentHistory = (): Partial<AgentContext> => ({
  revision: null,
  lastExecution: null,
  messages: [],
  pendingToolCalls: [],
  queuedSteering: [],
  turnCount: 0,
  modelCalls: 0,
  toolCallsExecuted: 0,
  lastReply: '',
  lastError: null,
  stopReason: 'completed',
  initialPrompt: null,
  usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
});

export const createInitialAgentContext = (input: AgentInput = {}): AgentContext => {
  const { tools = [], prompt = '', messages = [], ...fields } = input;
  const config = parseAgentConfig(fields);
  return {
    ...config,
    initialPrompt: prompt.trim() ? prompt : null,
    maxTokens: config.maxTokens ?? null,
    maxCostUsd: config.maxCostUsd ?? null,
    toolSpecs: normalizeAgentTools(tools),
    messages: consumeQueuedSteering(
      messages,
      [prompt].filter((text) => text.trim().length > 0),
    ),
    pendingToolCalls: [],
    queuedSteering: [],
    turnCount: 0,
    modelCalls: 0,
    toolCallsExecuted: 0,
    lastReply: '',
    lastError: null,
    stopReason: 'completed',
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
  };
};

export const appendUserPrompt = (context: AgentContext, text: string): Partial<AgentContext> => ({
  messages: [...context.messages, { role: 'user', content: text, timestamp: Date.now() }],
  pendingToolCalls: [],
  lastError: null,
});
export const queueSteeringPrompt = (
  context: AgentContext,
  text: string,
): Partial<AgentContext> => ({
  queuedSteering: [...context.queuedSteering, text],
});
export const consumeQueuedSteering = (
  messages: readonly RequestMessage[],
  queued: readonly string[],
): readonly RequestMessage[] => [
  ...messages,
  ...queued.map((content) => ({ role: 'user' as const, content, timestamp: Date.now() })),
];
export const estimateContextChars = (messages: readonly RequestMessage[]): number =>
  messages.reduce((sum, message) => sum + estimateMessageChars(message), 0);
export const compactAgentHistory = (context: AgentContext): Partial<AgentContext> => ({
  messages: compactMessages(context.messages, {
    maxChars: context.compactionThresholdChars,
    preserveRecent: 2,
  }).messages,
});
