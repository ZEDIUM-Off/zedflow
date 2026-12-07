import { createKitActorPlaceholders, defineMachinePackage, type KitActors } from '@zf/kit';
import { setup, types } from 'xstate';
import type {
  AgentContext,
  AgentInput,
  AgentOutput,
  ModelReference,
  ThinkingLevel,
} from './config.ts';
import { createInitialAgentContext, queueSteeringPrompt, resetAgentHistory } from './helpers.ts';
import {
  handleCancel,
  handleCompaction,
  handleModelDone,
  handlePrompt,
  handleToolDone,
  handleTurnError,
} from './transitions.ts';
import { buildAgentModelCallInput, selectNextAgentToolCall } from './turn-helpers.ts';

const buildAgentOutput = (context: AgentContext): AgentOutput => ({
  turnCount: context.turnCount,
  lastReply: context.lastReply,
  messages: context.messages,
  toolCallsExecuted: context.toolCallsExecuted,
});

const baseAgentMachine = setup({
  schemas: {
    input: types<AgentInput>(),
    context: types<AgentContext>(),
    events: {
      PROMPT: types<{ readonly text: string }>(),
      STEER: types<{ readonly text: string }>(),
      SET_MODEL: types<{ readonly model: ModelReference }>(),
      SET_THINKING: types<{ readonly thinking: ThinkingLevel }>(),
      SET_TOOLS: types<{ readonly tools: readonly string[] }>(),
      CANCEL: types<Record<string, never>>(),
      RESET: types<Record<string, never>>(),
      STOP: types<Record<string, never>>(),
    },
    output: types<AgentOutput>(),
    rejections: {
      'agent.busy': types<void>(),
      'agent.idle': types<void>(),
    },
  },
  actors: createKitActorPlaceholders(),
}).createMachine({
  id: 'agent',
  context: ({ input }) => createInitialAgentContext(input),
  initial: 'idle',
  on: {
    SET_MODEL: ({ event }) => ({ context: { model: event.model } }),
    SET_THINKING: ({ event }) => ({ context: { thinking: event.thinking } }),
    SET_TOOLS: ({ event }) => ({ context: { tools: [...event.tools] } }),
  },
  states: {
    idle: {
      on: {
        PROMPT: ({ context, event }) => handlePrompt(context, event.text),
        RESET: () => ({ context: resetAgentHistory() }),
        STEER: ({ reject }) => reject([{ type: 'agent.idle' }]),
        CANCEL: ({ reject }) => reject([{ type: 'agent.idle' }]),
        STOP: { target: 'stopped' },
      },
    },
    turn: {
      initial: 'callingModel',
      on: {
        PROMPT: ({ reject }) => reject([{ type: 'agent.busy' }]),
        RESET: ({ reject }) => reject([{ type: 'agent.busy' }]),
        STEER: ({ context, event }) => ({ context: queueSteeringPrompt(context, event.text) }),
        CANCEL: () => handleCancel(),
        STOP: { target: '#agent.stopped' },
      },
      states: {
        callingModel: {
          invoke: {
            src: 'modelCall',
            input: ({ context }) => buildAgentModelCallInput(context),
            onDone: ({ context, output }) => handleModelDone(context, output),
            onError: ({ event }) => handleTurnError(event.error),
          },
        },
        executingTools: {
          invoke: {
            src: 'toolCall',
            input: ({ context }) => selectNextAgentToolCall(context),
            onDone: ({ context, output }) => handleToolDone(context, output),
            onError: ({ event }) => handleTurnError(event.error),
          },
        },
      },
    },
    compacting: {
      always: ({ context }) => handleCompaction(context),
    },
    stopped: {
      type: 'final',
      output: ({ context }) => buildAgentOutput(context),
    },
  },
});

export type AgentMachine = typeof baseAgentMachine;

export const createAgentMachine = (actors?: Partial<KitActors>): AgentMachine =>
  actors !== undefined
    ? baseAgentMachine.provide({ actors: { ...createKitActorPlaceholders(), ...actors } })
    : baseAgentMachine;

export const agentPackage = defineMachinePackage({
  id: 'agent',
  version: '0.1.0',
  description:
    'Reference built-in interactive agent machine with dynamic model, thinking, and tool controls.',
  tags: ['builtin', 'agent'],
  createLogic: () => createAgentMachine(),
});
