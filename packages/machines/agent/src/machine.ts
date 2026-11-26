import { createKitActorPlaceholders, defineMachinePackage, type KitActors } from '@zf/kit';
import {
  type AgentTurnMachine,
  type AgentTurnOutput,
  createAgentTurnMachine,
  type ThinkingLevel,
  type TurnModelRef,
} from '@zf/machine-agent-turn';
import { setup, types } from 'xstate';
import type { AgentContext, AgentInput, AgentOutput } from './config.ts';
import {
  appendUserPrompt,
  buildAgentTurnInput,
  compactAgentHistory,
  consumeQueuedSteering,
  createInitialAgentContext,
  estimateContextChars,
  queueSteeringPrompt,
  resetAgentHistory,
} from './helpers.ts';

type AgentTarget = 'idle' | 'runningTurn' | 'compacting' | 'stopped';

interface AgentTransition {
  readonly target: AgentTarget;
  readonly reenter?: boolean;
  readonly context: Partial<AgentContext>;
}

interface AgentActors extends KitActors {
  readonly agentTurn: AgentTurnMachine;
}

const resolveTurnActor = (actors: AgentActors): AgentTurnMachine =>
  actors.agentTurn.provide({
    actors: {
      modelCall: actors.modelCall,
      classifyCall: actors.classifyCall,
      imageCall: actors.imageCall,
      toolCall: actors.toolCall,
    },
  });

const handlePrompt = (context: AgentContext, text: string): AgentTransition => ({
  target: 'runningTurn',
  context: appendUserPrompt(context, text),
});

const handleDoneTurn = (
  context: AgentContext,
  output: Extract<AgentTurnOutput, { readonly status: 'done' }>,
): AgentTransition => {
  const base = {
    messages: output.messages,
    turnCount: context.turnCount + 1,
    lastReply: output.reply,
    lastError: null,
  };
  if (estimateContextChars(output.messages) > context.maxContextChars) {
    return { target: 'compacting', context: base };
  }
  if (context.queuedSteering.length > 0) {
    const messages = consumeQueuedSteering(output.messages, context.queuedSteering);
    return {
      target: 'runningTurn',
      reenter: true,
      context: { ...base, messages, queuedSteering: [] },
    };
  }
  return { target: 'idle', context: base };
};

const handleTurnDone = (context: AgentContext, rawOutput: unknown): AgentTransition => {
  const output = rawOutput as AgentTurnOutput | null | undefined;
  if (output?.status === 'failed') {
    return {
      target: 'idle',
      context: { messages: output.messages, lastError: output.error, queuedSteering: [] },
    };
  }
  if (output?.status === 'cancelled') {
    return { target: 'idle', context: { messages: output.messages, queuedSteering: [] } };
  }
  if (output?.status === 'done') {
    return handleDoneTurn(context, output);
  }
  return { target: 'idle', context: { lastError: 'Invalid turn output', queuedSteering: [] } };
};

const handleTurnError = (error: unknown): AgentTransition => ({
  target: 'idle',
  context: {
    lastError: error instanceof Error ? error.message : String(error),
    queuedSteering: [],
  },
});

const handleCompaction = (context: AgentContext): AgentTransition => {
  const compacted = compactAgentHistory(context);
  const messages = compacted.messages ?? context.messages;
  if (context.queuedSteering.length > 0) {
    return {
      target: 'runningTurn',
      context: {
        messages: consumeQueuedSteering(messages, context.queuedSteering),
        queuedSteering: [],
      },
    };
  }
  return { target: 'idle', context: { messages } };
};

const buildAgentOutput = (context: AgentContext): AgentOutput => ({
  turnCount: context.turnCount,
  lastReply: context.lastReply,
  messages: context.messages,
});

const baseAgentMachine = setup({
  schemas: {
    input: types<AgentInput>(),
    context: types<AgentContext>(),
    events: {
      PROMPT: types<{ readonly text: string }>(),
      STEER: types<{ readonly text: string }>(),
      SET_MODEL: types<{ readonly model: TurnModelRef }>(),
      SET_THINKING: types<{ readonly thinking: ThinkingLevel }>(),
      SET_TOOLS: types<{ readonly tools: readonly string[] }>(),
      CANCEL: types<Record<string, never>>(),
      RESET: types<Record<string, never>>(),
      STOP: types<Record<string, never>>(),
    },
    output: types<AgentOutput>(),
  },
  actors: {
    ...createKitActorPlaceholders(),
    agentTurn: createAgentTurnMachine(),
  },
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
        STOP: { target: 'stopped' },
      },
    },
    runningTurn: {
      invoke: {
        id: 'agentTurn',
        src: ({ actors }) => resolveTurnActor(actors),
        input: ({ context }) => buildAgentTurnInput(context),
        onDone: ({ context, output }: { context: AgentContext; output: unknown }) =>
          handleTurnDone(context, output),
        onError: ({ event }) => handleTurnError(event.error),
      },
      on: {
        STEER: ({ context, event }) => ({ context: queueSteeringPrompt(context, event.text) }),
        CANCEL: () => ({ target: 'idle', context: { queuedSteering: [] } }),
        STOP: { target: 'stopped' },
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

export const createAgentMachine = (actors?: Partial<KitActors>): AgentMachine => {
  if (actors === undefined) {
    return baseAgentMachine;
  }
  const merged = { ...createKitActorPlaceholders(), ...actors };
  return baseAgentMachine.provide({
    actors: { ...merged, agentTurn: createAgentTurnMachine(merged) },
  });
};

export const agentPackage = defineMachinePackage({
  id: 'agent',
  version: '0.1.0',
  description:
    'Reference built-in interactive agent machine with dynamic model, thinking, and tool controls.',
  tags: ['builtin', 'agent'],
  createLogic: () => createAgentMachine(),
});
