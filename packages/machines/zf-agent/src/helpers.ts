import { compactMessages, estimateMessageChars, type RequestMessage } from '@zf/kit';
import type { AgentContext, AgentInput, ModelReference } from './config.ts';

const DEFAULT_LIMITS = {
  thinking: 'off' as const,
  systemPrompt: '',
  tools: ['coding'] as readonly string[],
  maxSteps: 12,
  maxContextChars: 64_000,
};

const cloneModelRef = (model: ModelReference): ModelReference =>
  typeof model === 'string' ? model : { provider: model.provider, id: model.id };

export const createInitialAgentContext = (input: AgentInput): AgentContext => ({
  model: cloneModelRef(input.model),
  thinking: input.thinking ?? DEFAULT_LIMITS.thinking,
  systemPrompt: input.systemPrompt ?? DEFAULT_LIMITS.systemPrompt,
  tools: [...(input.tools ?? DEFAULT_LIMITS.tools)],
  toolSpecs: [...(input.toolSpecs ?? [])],
  maxSteps: input.maxSteps ?? DEFAULT_LIMITS.maxSteps,
  maxContextChars: input.maxContextChars ?? DEFAULT_LIMITS.maxContextChars,
  messages: [...(input.messages ?? [])],
  pendingToolCalls: [],
  queuedSteering: [],
  turnStep: 0,
  turnCount: 0,
  toolCallsExecuted: 0,
  lastReply: '',
  lastError: null,
});

export const appendUserPrompt = (context: AgentContext, text: string): Partial<AgentContext> => ({
  messages: [...context.messages, { role: 'user', content: text, timestamp: Date.now() }],
  turnStep: 0,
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
  ...queued.map((content) => ({
    role: 'user' as const,
    content,
    timestamp: Date.now(),
  })),
];

export const estimateContextChars = (messages: readonly RequestMessage[]): number =>
  messages.reduce((sum, message) => sum + estimateMessageChars(message), 0);

export const compactAgentHistory = (context: AgentContext): Partial<AgentContext> => {
  const result = compactMessages(context.messages, {
    maxChars: context.maxContextChars,
    preserveRecent: 2,
  });
  return { messages: result.messages };
};

export const resetAgentHistory = (): Partial<AgentContext> => ({
  messages: [],
  pendingToolCalls: [],
  queuedSteering: [],
  turnStep: 0,
  turnCount: 0,
  toolCallsExecuted: 0,
  lastReply: '',
  lastError: null,
});
