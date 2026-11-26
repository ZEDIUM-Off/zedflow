import { compactMessages, estimateMessageChars, type RequestMessage } from '@zf/kit';
import type { AgentTurnInput } from '@zf/machine-agent-turn';
import type { AgentContext, AgentInput } from './config.ts';

const DEFAULT_LIMITS = {
  thinking: 'off' as const,
  systemPrompt: '',
  tools: ['coding'] as readonly string[],
  maxStepsPerTurn: 12,
  maxContextChars: 64_000,
};

export const createInitialAgentContext = (input: AgentInput): AgentContext => ({
  model: { provider: input.model.provider, id: input.model.id },
  thinking: input.thinking ?? DEFAULT_LIMITS.thinking,
  systemPrompt: input.systemPrompt ?? DEFAULT_LIMITS.systemPrompt,
  tools: [...(input.tools ?? DEFAULT_LIMITS.tools)],
  toolSpecs: [...(input.toolSpecs ?? [])],
  maxStepsPerTurn: input.maxStepsPerTurn ?? DEFAULT_LIMITS.maxStepsPerTurn,
  maxContextChars: input.maxContextChars ?? DEFAULT_LIMITS.maxContextChars,
  messages: [...(input.messages ?? [])],
  queuedSteering: [],
  turnCount: 0,
  lastReply: '',
  lastError: null,
});

export const appendUserPrompt = (context: AgentContext, text: string): Partial<AgentContext> => ({
  messages: [...context.messages, { role: 'user', content: text, timestamp: Date.now() }],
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

export const buildAgentTurnInput = (context: AgentContext): AgentTurnInput => ({
  model: context.model,
  messages: context.messages,
  thinking: context.thinking,
  systemPrompt: context.systemPrompt,
  tools: context.tools,
  toolSpecs: context.toolSpecs,
  maxSteps: context.maxStepsPerTurn,
  maxChars: context.maxContextChars,
});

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
  queuedSteering: [],
  turnCount: 0,
  lastReply: '',
  lastError: null,
});
