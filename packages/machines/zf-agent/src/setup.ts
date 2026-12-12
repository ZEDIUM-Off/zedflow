import { setup, types } from 'xstate';
import { modelCall, codeCall } from '@zf/kit';
import type { ZedflowTool } from '@zf/tools';
import type {
  AgentContext,
  AgentInput,
  AgentOutput,
  ModelReference,
  ThinkingLevel,
} from './config.ts';

export const buildAgentOutput = (context: AgentContext): AgentOutput => ({
  ...(context.revision ? { revision: context.revision } : {}),
  turnCount: context.turnCount,
  lastReply: context.lastReply,
  lastError: context.lastError,
  messages: context.messages,
  toolCallsExecuted: context.toolCallsExecuted,
  usage: context.usage,
  stopReason: context.stopReason,
});

export const agentSetup = setup({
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
      'agent.modelRejected': types<void>(),
    },
  },
  actors: { modelCall, codeCall: codeCall.configure({}) },
});
