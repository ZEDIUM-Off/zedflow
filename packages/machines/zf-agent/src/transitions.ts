import type { ModelCallResult, RequestMessage, CodeCallResult } from '@zf/kit';
import type { AgentContext } from './config.ts';
import { accumulateAgentUsage, agentLimitReason } from './budgets.ts';
import {
  appendUserPrompt,
  compactAgentHistory,
  consumeQueuedSteering,
  estimateContextChars,
} from './helpers.ts';
import { appendAssistantMessage, appendToolResultMessage } from './turn-helpers.ts';

export type CallingModelTarget =
  | 'executingTools'
  | 'checkingModel'
  | '#agent.compacting'
  | '#agent.idle'
  | '#agent.stopped';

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
  context: { pendingToolCalls: [], queuedSteering: [] },
});

export const handleTurnError = (
  context: AgentContext,
  error: unknown,
): AgentTransition<'#agent.idle' | '#agent.stopped'> => ({
  target: context.autoStop ? '#agent.stopped' : '#agent.idle',
  context: {
    ...(context.autoStop ? { stopReason: 'error' } : {}),
    lastError: error instanceof Error ? error.message : String(error),
    pendingToolCalls: [],
    queuedSteering: [],
  },
});

const finishTurn = (
  context: AgentContext,
  messages: readonly RequestMessage[],
  lastReply: string,
): AgentTransition<'#agent.compacting' | '#agent.idle' | '#agent.stopped'> => {
  const stopReason = agentLimitReason(context) ?? (context.autoStop ? 'auto_stopped' : 'completed');
  const needsCompact = estimateContextChars(messages) > context.compactionThresholdChars;
  return {
    target:
      stopReason !== 'completed'
        ? '#agent.stopped'
        : needsCompact
          ? '#agent.compacting'
          : '#agent.idle',
    context: {
      ...context,
      stopReason,
      messages,
      turnCount: context.turnCount + 1,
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
  const next = {
    ...context,
    usage: accumulateAgentUsage(context.usage, output.usage),
    modelCalls: context.modelCalls + 1,
  };
  if (output.stopReason === 'error') {
    const failure = handleTurnError(next, output.errorMessage ?? 'Model call failed');
    return { ...failure, context: { ...next, ...failure.context } };
  }
  if (agentLimitReason(next)) {
    return finishTurn(next, appendAssistantMessage(context.messages, output), output.text);
  }
  const messages = appendAssistantMessage(context.messages, output);
  if (output.toolCalls.length > 0) {
    return {
      target: 'executingTools',
      context: {
        messages,
        usage: next.usage,
        modelCalls: next.modelCalls,
        pendingToolCalls: [...output.toolCalls],
        lastReply: output.text,
        lastError: null,
      },
    };
  }
  if (context.queuedSteering.length > 0) {
    return {
      target: 'checkingModel',
      reenter: true,
      context: {
        messages: consumeQueuedSteering(messages, context.queuedSteering),
        usage: next.usage,
        modelCalls: next.modelCalls,
        pendingToolCalls: [],
        queuedSteering: [],
        lastReply: output.text,
        lastError: null,
      },
    };
  }
  return finishTurn(next, messages, output.text);
};

export const handleToolDone = (
  context: AgentContext,
  output: CodeCallResult,
): AgentTransition<'checkingModel' | 'executingTools' | '#agent.stopped'> => {
  const messages = appendToolResultMessage(context.messages, output);
  const toolCallsExecuted = context.toolCallsExecuted + 1;
  const update = {
    lastExecution: { ordinal: toolCallsExecuted, ok: output.ok, durationMs: output.durationMs },
    ...(output.revision !== undefined ? { revision: output.revision } : {}),
    usage: (output.usage ?? []).reduce(accumulateAgentUsage, context.usage),
    modelCalls: context.modelCalls + (output.usage?.length ?? 0),
  };
  const stopReason = agentLimitReason({ ...context, ...update });
  if (stopReason) {
    return {
      target: '#agent.stopped',
      context: { ...update, messages, pendingToolCalls: [], toolCallsExecuted, stopReason },
    };
  }
  const remaining = context.pendingToolCalls.slice(1);
  if (context.queuedSteering.length > 0) {
    return {
      target: 'checkingModel',
      context: {
        ...update,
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
      context: { ...update, messages, pendingToolCalls: remaining, toolCallsExecuted },
    };
  }
  return {
    target: 'checkingModel',
    context: { ...update, messages, pendingToolCalls: [], toolCallsExecuted },
  };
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
      },
    };
  }
  return { target: 'idle', context: { messages } };
};

export const handleInitialPrompt = (context: AgentContext): AgentTransition<'idle' | 'turn'> => ({
  target: context.initialPrompt === null ? 'idle' : 'turn',
  context: { initialPrompt: null },
});
