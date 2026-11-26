import {
  createKitActorPlaceholders,
  defineMachinePackage,
  type KitActors,
  type ModelCallResult,
  type RequestMessage,
  type ToolCallResult,
} from '@zf/kit';
import { setup, types } from 'xstate';
import type { AgentTurnContext, AgentTurnInput, AgentTurnOutput } from './config.ts';
import {
  appendAssistantMessage,
  appendToolResultMessage,
  buildModelCallInput,
  createInitialTurnContext,
  selectNextToolCall,
} from './helpers.ts';

type TurnTarget = 'callingModel' | 'executingTools' | 'done' | 'failed' | 'cancelled';

interface TurnTransition {
  readonly target: TurnTarget;
  readonly reenter?: boolean;
  readonly context: Partial<AgentTurnContext>;
}

const formatTurnError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const appendSteeringMessages = (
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

const handleModelDone = (context: AgentTurnContext, output: ModelCallResult): TurnTransition => {
  const messages = appendAssistantMessage(context.messages, output);
  const step = context.step + 1;
  if (output.toolCalls.length > 0 && step < context.maxSteps) {
    return {
      target: 'executingTools',
      context: { messages, step, pendingToolCalls: [...output.toolCalls], reply: output.text },
    };
  }
  if (context.steeringPrompts.length > 0 && step < context.maxSteps) {
    const steered = appendSteeringMessages(messages, context.steeringPrompts);
    return {
      target: 'callingModel',
      reenter: true,
      context: { messages: steered, step, pendingToolCalls: [], steeringPrompts: [] },
    };
  }
  return {
    target: 'done',
    context: { messages, step, pendingToolCalls: [], reply: output.text },
  };
};

const handleTurnError = (error: unknown): TurnTransition => ({
  target: 'failed',
  context: { error: formatTurnError(error), pendingToolCalls: [] },
});

const handleToolDone = (context: AgentTurnContext, output: ToolCallResult): TurnTransition => {
  const messages = appendToolResultMessage(context.messages, output);
  const remaining = context.pendingToolCalls.slice(1);
  const toolCallsExecuted = context.toolCallsExecuted + 1;
  if (remaining.length > 0) {
    return {
      target: 'executingTools',
      reenter: true,
      context: { messages, pendingToolCalls: remaining, toolCallsExecuted },
    };
  }
  const steered = appendSteeringMessages(messages, context.steeringPrompts);
  return {
    target: 'callingModel',
    context: { messages: steered, pendingToolCalls: [], toolCallsExecuted, steeringPrompts: [] },
  };
};

const buildTurnOutput = (
  status: 'done' | 'failed' | 'cancelled',
  context: AgentTurnContext,
): AgentTurnOutput => {
  if (status === 'done') {
    return {
      status: 'done',
      reply: context.reply,
      messages: context.messages,
      steps: context.step,
      toolCallsExecuted: context.toolCallsExecuted,
    };
  }
  if (status === 'failed') {
    return {
      status: 'failed',
      error: context.error ?? 'Turn execution failed',
      messages: context.messages,
      steps: context.step,
    };
  }
  return { status: 'cancelled', messages: context.messages, steps: context.step };
};

const baseAgentTurnMachine = setup({
  schemas: {
    input: types<AgentTurnInput>(),
    context: types<AgentTurnContext>(),
    events: {
      CANCEL: types<Record<string, never>>(),
      STEER: types<{ readonly text: string }>(),
    },
    output: types<AgentTurnOutput>(),
  },
  actors: createKitActorPlaceholders(),
}).createMachine({
  id: 'agent-turn',
  context: ({ input }) => createInitialTurnContext(input),
  initial: 'callingModel',
  states: {
    callingModel: {
      invoke: {
        src: 'modelCall',
        input: ({ context }) => buildModelCallInput(context),
        onDone: ({ context, output }) => handleModelDone(context, output),
        onError: ({ event }) => handleTurnError(event.error),
      },
      on: {
        CANCEL: { target: 'cancelled' },
        STEER: ({ context, event }) => ({
          context: { steeringPrompts: [...context.steeringPrompts, event.text] },
        }),
      },
    },
    executingTools: {
      invoke: {
        src: 'toolCall',
        input: ({ context }) => selectNextToolCall(context),
        onDone: ({ context, output }) => handleToolDone(context, output),
        onError: ({ event }) => handleTurnError(event.error),
      },
      on: {
        CANCEL: { target: 'cancelled' },
        STEER: ({ context, event }) => ({
          context: { steeringPrompts: [...context.steeringPrompts, event.text] },
        }),
      },
    },
    done: {
      type: 'final',
      output: ({ context }) => buildTurnOutput('done', context),
    },
    failed: {
      type: 'final',
      output: ({ context }) => buildTurnOutput('failed', context),
    },
    cancelled: {
      type: 'final',
      output: ({ context }) => buildTurnOutput('cancelled', context),
    },
  },
});

export type AgentTurnMachine = typeof baseAgentTurnMachine;

export const createAgentTurnMachine = (actors?: Partial<KitActors>): AgentTurnMachine =>
  actors !== undefined
    ? baseAgentTurnMachine.provide({ actors: { ...createKitActorPlaceholders(), ...actors } })
    : baseAgentTurnMachine;

export const agentTurnPackage = defineMachinePackage({
  id: 'agent-turn',
  version: '0.1.0',
  description: 'Reusable single-turn agentic loop machine for model and tool execution.',
  tags: ['builtin', 'agent', 'turn'],
  createLogic: () => createAgentTurnMachine(),
});
