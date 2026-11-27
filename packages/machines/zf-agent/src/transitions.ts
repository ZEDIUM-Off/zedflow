import type { ModelCallResult, RequestMessage, ToolCallResult } from '@zf/kit';
import type { AgentContext } from './config.ts';
import {
  appendUserPrompt,
  compactAgentHistory,
  consumeQueuedSteering,
  estimateContextChars,
} from './helpers.ts';
import { appendAssistantMessage, appendToolResultMessage } from './turn-helpers.ts';

export type CallingModelTarget =
  | 'executingTools'
  | 'callingModel'
  | '#agent.compacting'
  | '#agent.idle';

export interface AgentTransition<TTarget extends string> {
  readonly target: TTarget;
  readonly reenter?: boolean;
  readonly context: Partial<AgentContext>;
}

export const handlePrompt = (context: AgentContext, text: string): AgentTransition<'turn'> => ({
  target: 'turn',
  context: appendUserPrompt(context, text),
});

export const handleCancel = (): AgentTransition<'#agent.idle'> => ({
  target: '#agent.idle',
  context: { pendingToolCalls: [], queuedSteering: [], turnStep: 0 },
});

export const handleTurnError = (error: unknown): AgentTransition<'#agent.idle'> => ({
  target: '#agent.idle',
  context: {
    lastError: error instanceof Error ? error.message : String(error),
    pendingToolCalls: [],
    queuedSteering: [],
    turnStep: 0,
  },
});

const finishTurn = (
  context: AgentContext,
  messages: readonly RequestMessage[],
  lastReply: string,
): AgentTransition<'#agent.compacting' | '#agent.idle'> => {
  const needsCompact = estimateContextChars(messages) > context.maxContextChars;
  return {
    target: needsCompact ? '#agent.compacting' : '#agent.idle',
    context: {
      messages,
      turnCount: context.turnCount + 1,
      turnStep: 0,
      pendingToolCalls: [],
      lastReply,
      lastError: null,
      ...(needsCompact ? {} : { queuedSteering: [] }),
    },
  };
};

export const handleModelDone = (
  context: AgentContext,
  output: ModelCallResult,
): AgentTransition<CallingModelTarget> => {
  if (output.stopReason === 'error') {
    return handleTurnError(output.errorMessage ?? 'Model call failed');
  }
  const messages = appendAssistantMessage(context.messages, output);
  const nextStep = context.turnStep + 1;
  if (output.toolCalls.length > 0 && nextStep < context.maxSteps) {
    return {
      target: 'executingTools',
      context: {
        messages,
        turnStep: nextStep,
        pendingToolCalls: [...output.toolCalls],
        lastReply: output.text,
        lastError: null,
      },
    };
  }
  if (context.queuedSteering.length > 0 && nextStep < context.maxSteps) {
    return {
      target: 'callingModel',
      reenter: true,
      context: {
        messages: consumeQueuedSteering(messages, context.queuedSteering),
        turnStep: nextStep,
        pendingToolCalls: [],
        queuedSteering: [],
        lastReply: output.text,
        lastError: null,
      },
    };
  }
  return finishTurn(context, messages, output.text);
};

export const handleToolDone = (
  context: AgentContext,
  output: ToolCallResult,
): AgentTransition<'callingModel' | 'executingTools'> => {
  const messages = appendToolResultMessage(context.messages, output);
  const toolCallsExecuted = context.toolCallsExecuted + 1;
  const remaining = context.pendingToolCalls.slice(1);
  if (context.queuedSteering.length > 0) {
    return {
      target: 'callingModel',
      context: {
        messages: consumeQueuedSteering(messages, context.queuedSteering),
        pendingToolCalls: [],
        queuedSteering: [],
        toolCallsExecuted,
      },
    };
  }
  if (remaining.length > 0) {
    return {
      target: 'executingTools',
      reenter: true,
      context: { messages, pendingToolCalls: remaining, toolCallsExecuted },
    };
  }
  return { target: 'callingModel', context: { messages, pendingToolCalls: [], toolCallsExecuted } };
};

export const handleCompaction = (context: AgentContext): AgentTransition<'turn' | 'idle'> => {
  const compacted = compactAgentHistory(context);
  const messages = compacted.messages ?? context.messages;
  if (context.queuedSteering.length > 0) {
    return {
      target: 'turn',
      context: {
        messages: consumeQueuedSteering(messages, context.queuedSteering),
        queuedSteering: [],
        pendingToolCalls: [],
        turnStep: 0,
      },
    };
  }
  return { target: 'idle', context: { messages } };
};
