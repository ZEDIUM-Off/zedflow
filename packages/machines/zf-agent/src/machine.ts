import { agentClientDefinition, type ModelCatalog } from './client.ts';
import { defineMachinePackage, codeCall } from '@zf/kit';
import { defineConfig, intersectModelCatalogConfig } from '@zf/config';
import type { ZedflowTool } from '@zf/tools';
import { agentSetup, buildAgentOutput } from './setup.ts';
import { AgentModelPolicy, mergeAgentConfig } from './model-policy.ts';
import type { AgentConfig, AgentConfigureInput, AgentContext, AgentInput } from './config.ts';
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

class AgentDefinition {
  readonly #config: AgentConfigureInput;
  readonly #defaults: AgentConfig;
  readonly #modelExplicit: boolean;
  readonly #policy: AgentModelPolicy;
  public constructor(config: AgentConfigureInput, defaults: AgentConfig, modelExplicit: boolean) {
    this.#modelExplicit = modelExplicit;
    this.#policy = new AgentModelPolicy(config);
    this.#defaults = defaults;
    this.#config = config;
  }
  #initialContext(input: AgentInput = {}): AgentContext {
    const context = createInitialAgentContext({
      ...this.#defaults,
      tools: this.#config.tools ?? [],
      ...input,
      modelCatalog: intersectModelCatalogConfig(this.#defaults.modelCatalog, input.modelCatalog),
      modelSelection:
        this.#defaults.modelSelection === 'fixed'
          ? 'fixed'
          : (input.modelSelection ?? this.#defaults.modelSelection),
      model:
        input.model !== undefined
          ? input.model
          : !this.#modelExplicit && input.defaultModel !== undefined
            ? input.defaultModel
            : this.#defaults.model,
    });
    this.#policy.validate(context.model, context.modelCatalog);
    return context;
  }

  public readonly machine = agentSetup.createMachine({
    id: 'agent',
    context: ({ input }) => this.#initialContext(input),
    initial: 'starting',
    on: {
      SET_MODEL: ({ context, event, reject }) =>
        this.#policy.accepts(context, event.model)
          ? { context: { model: event.model } }
          : reject([{ type: 'agent.modelRejected' }]),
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
        initial: 'checkingModel',
        on: {
          PROMPT: ({ reject }) => reject([{ type: 'agent.busy' }]),
          RESET: ({ reject }) => reject([{ type: 'agent.busy' }]),
          STEER: ({ context, event }) => ({ context: queueSteeringPrompt(context, event.text) }),
          CANCEL: () => handleCancel(),
          STOP: { target: '#agent.stopped', context: { stopReason: 'stopped' } },
        },
        states: {
          checkingModel: {
            always: ({ context }) => {
              try {
                this.#policy.validate(context.model, context.modelCatalog);
                return { target: 'callingModel' };
              } catch (error) {
                return handleTurnError(context, error);
              }
            },
          },
          callingModel: {
            invoke: {
              src: 'modelCall',
              input: ({ context }) => {
                this.#policy.validate(context.model, context.modelCatalog);
                return buildAgentModelCallInput(
                  context,
                  this.#config.buildRequest,
                  this.#config.skills,
                );
              },
              onDone: ({ context, output }) => handleModelDone(context, output),
              onError: ({ context, event }) => handleTurnError(context, event.error),
            },
          },
          executingTools: {
            invoke: {
              src: 'codeCall',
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
export type AgentMachine = AgentDefinition['machine'] & {
  readonly client: typeof agentClientDefinition;
  readonly configure: (overrides: AgentConfigureInput) => AgentMachine;
  readonly tools: readonly ZedflowTool[];
  readonly modelCatalog?: ModelCatalog;
  readonly agentConfig: Readonly<AgentConfig>;
  readonly agentModelExplicit: boolean;
};

const codeKeys = new Set([
  'modules',
  'skills',
  'machines',
  'actors',
  'archive',
  'toolExecutor',
  'timeoutMs',
  'memoryLimitBytes',
  'maxCalls',
  'validateModel',
]);

const configureAgent = (config: AgentConfigureInput): AgentMachine => {
  const { tools = [], buildRequest, catalog, ...rest } = config;
  const fields = Object.fromEntries(Object.entries(rest).filter(([key]) => !codeKeys.has(key)));
  const code = Object.fromEntries(
    Object.entries(rest).filter(([key, value]) => codeKeys.has(key) && value !== undefined),
  );
  const parsed = parseAgentConfig(fields);
  const options = {
    ...parsed,
    ...code,
    ...(catalog ? { catalog } : {}),
    tools: Object.freeze([...tools]),
    ...(buildRequest ? { buildRequest } : {}),
  };
  return Object.assign(
    new AgentDefinition(options, parsed, config.model !== undefined).machine.provide({
      actors: {
        codeCall: codeCall.configure({
          ...code,
          ...(tools.length ? { tools } : {}),
          validateModel: (ref) => new AgentModelPolicy(options).validate(ref),
        }),
      },
    }),
    {
      client: agentClientDefinition,
      ...(catalog ? { modelCatalog: catalog } : {}),
      tools: options.tools,
      agentConfig: Object.freeze(parsed),
      agentModelExplicit: config.model !== undefined,
      configure: (overrides: AgentConfigureInput): AgentMachine =>
        configureAgent(mergeAgentConfig(config, overrides)),
    },
  );
};

/** Configurable agent definition. Catalog availability is supplied by its host, never discovered here. */
export const agentMachine = configureAgent({});
export const agentPackage = defineMachinePackage({
  id: 'agent',
  client: agentClientDefinition,
  version: '0.1.0',
  description: 'Composable agent loop with native usage budgets and configurable tools.',
  tags: ['builtin', 'agent'],
  config: defineConfig({ schema: agentConfigSchema, defaults: defaultAgentConfig }),
  createLogic: (config: AgentConfig) => agentMachine.configure(config),
});
