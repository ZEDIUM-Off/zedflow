import { defineMachinePackage, modelCall, toolCall } from '@zf/kit';
import { defineConfig } from '@zf/config';
import type { ZedflowTool } from '@zf/tools';
import { setup, types } from 'xstate';
import type {
  AgentConfig,
  AgentConfigureInput,
  AgentContext,
  AgentInput,
  AgentOutput,
  ModelReference,
  ThinkingLevel,
} from './config.ts';
import { agentConfigSchema, defaultAgentConfig, parseAgentConfig } from './config.ts';
import {
  createInitialAgentContext,
  normalizeAgentTools,
  queueSteeringPrompt,
  resetAgentHistory,
} from './helpers.ts';
import {
  handleCancel,
  handleInitialPrompt,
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
  lastError: context.lastError,
  messages: context.messages,
  toolCallsExecuted: context.toolCallsExecuted,
  usage: context.usage,
  stopReason: context.stopReason,
});

const agentSetup = setup({
  schemas: {
    input: types<AgentInput>(),
    context: types<AgentContext>(),
    events: {
      PROMPT: types<{ readonly text: string }>(),
      STEER: types<{ readonly text: string }>(),
      SET_MODEL: types<{ readonly model: ModelReference }>(),
      SET_THINKING: types<{ readonly thinking: ThinkingLevel }>(),
      SET_TOOLS: types<{ readonly tools: readonly ZedflowTool[] }>(),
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
  actors: { modelCall, toolCall },
});

class AgentDefinition {
  readonly #config: AgentConfigureInput;

  public constructor(config: AgentConfigureInput) {
    this.#config = config;
  }

  #initialContext(input: AgentInput): AgentContext {
    const { buildRequest, ...defaults } = this.#config;
    void buildRequest;
    return createInitialAgentContext({ ...defaults, ...input });
  }

  public readonly machine = agentSetup.createMachine({
    id: 'agent',
    context: ({ input }) => this.#initialContext(input),
    initial: 'starting',
    on: {
      SET_MODEL: ({ event }) => ({ context: { model: event.model } }),
      SET_THINKING: ({ event }) => ({ context: { thinking: event.thinking } }),
      SET_TOOLS: ({ event }) => ({ context: { toolSpecs: normalizeAgentTools(event.tools) } }),
    },
    states: {
      starting: {
        always: ({ context }) => handleInitialPrompt(context),
      },
      idle: {
        on: {
          PROMPT: ({ context, event }) => handlePrompt(context, event.text),
          RESET: () => ({ context: resetAgentHistory() }),
          STEER: ({ reject }) => reject([{ type: 'agent.idle' }]),
          CANCEL: ({ reject }) => reject([{ type: 'agent.idle' }]),
          STOP: { target: 'stopped', context: { stopReason: 'stopped' } },
        },
      },
      turn: {
        initial: 'callingModel',
        on: {
          PROMPT: ({ reject }) => reject([{ type: 'agent.busy' }]),
          RESET: ({ reject }) => reject([{ type: 'agent.busy' }]),
          STEER: ({ context, event }) => ({ context: queueSteeringPrompt(context, event.text) }),
          CANCEL: () => handleCancel(),
          STOP: { target: '#agent.stopped', context: { stopReason: 'stopped' } },
        },
        states: {
          callingModel: {
            invoke: {
              src: 'modelCall',
              input: ({ context }) => buildAgentModelCallInput(context, this.#config.buildRequest),
              onDone: ({ context, output }) => handleModelDone(context, output),
              onError: ({ context, event }) => handleTurnError(context, event.error),
            },
          },
          executingTools: {
            invoke: {
              src: 'toolCall',
              input: ({ context }) => selectNextAgentToolCall(context),
              onDone: ({ context, output }) => handleToolDone(context, output),
              onError: ({ context, event }) => handleTurnError(context, event.error),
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
}

type BaseAgentMachine = AgentDefinition['machine'];
export type AgentMachine = BaseAgentMachine & {
  readonly configure: (overrides: AgentConfigureInput) => AgentMachine;
  readonly tools: readonly ZedflowTool[];
  readonly agentConfig: Readonly<AgentConfig>;
};

const configureAgent = (config: AgentConfigureInput): AgentMachine => {
  const { tools = [], buildRequest, ...fields } = config;
  const parsed = parseAgentConfig(fields);
  const options = {
    ...parsed,
    tools: Object.freeze([...tools]),
    ...(buildRequest ? { buildRequest } : {}),
  };
  return Object.assign(new AgentDefinition(options).machine, {
    tools: options.tools,
    agentConfig: Object.freeze(parsed),
    configure: (overrides: AgentConfigureInput): AgentMachine =>
      configureAgent({ ...options, ...overrides }),
  });
};

export const agentMachine = configureAgent(defaultAgentConfig);
export const agentPackage = defineMachinePackage({
  id: 'agent',
  version: '0.1.0',
  description: 'Composable agent loop with native usage budgets and configurable tools.',
  tags: ['builtin', 'agent'],
  config: defineConfig({ schema: agentConfigSchema, defaults: defaultAgentConfig }),
  createLogic: (config: AgentConfig) => agentMachine.configure(config),
});
