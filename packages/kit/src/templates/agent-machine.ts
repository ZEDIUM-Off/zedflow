import { fillTemplate, type TemplateRenderContext } from './basic-workflow.ts';

const MACHINE_TEMPLATE = `import {
  createKitActorPlaceholders,
  HistoryElement,
  type ModelToolCall,
  RequestAssembler,
  type RequestMessage,
  SystemPromptElement,
} from '@zf/kit';
import { setup, types } from 'xstate';

export interface AgentMachineInput {
  readonly prompt: string;
  readonly modelRef: string;
}

export interface AgentMachineContext {
  readonly modelRef: string;
  readonly messages: readonly RequestMessage[];
  readonly pendingToolCall: ModelToolCall | undefined;
  readonly answer: string;
}

export interface AgentMachineOutput {
  readonly answer: string;
  readonly messages: readonly RequestMessage[];
}

export const createAgentMachine = () =>
  setup({
    schemas: {
      input: types<AgentMachineInput>(),
      context: types<AgentMachineContext>(),
      output: types<AgentMachineOutput>(),
    },
    actors: createKitActorPlaceholders(),
  }).createMachine({
    id: '__ID__',
    context: ({ input }) => ({
      modelRef: input.modelRef,
      messages: [{ role: 'user', content: input.prompt, timestamp: 0 }],
      pendingToolCall: undefined,
      answer: '',
    }),
    initial: 'thinking',
    states: {
      thinking: {
        invoke: {
          src: 'modelCall',
          input: ({ context }) => ({
            modelRef: context.modelRef,
            request: new RequestAssembler([
              new SystemPromptElement('You are a tool-using agent.'),
              new HistoryElement(context.messages),
            ]).assemble(),
          }),
          onDone: ({ context, output }) => {
            const nextMessages: RequestMessage[] = [
              ...context.messages,
              {
                role: 'assistant',
                content: output.text,
                ...(output.toolCalls.length > 0 ? { toolCalls: output.toolCalls } : {}),
                timestamp: Date.now(),
              },
            ];
            const firstCall = output.toolCalls[0];
            if (firstCall !== undefined) {
              return {
                target: 'callingTool',
                context: { messages: nextMessages, pendingToolCall: firstCall },
              };
            }
            return {
              target: 'done',
              context: { messages: nextMessages, answer: output.text, pendingToolCall: undefined },
            };
          },
        },
      },
      callingTool: {
        invoke: {
          src: 'toolCall',
          input: ({ context }) => ({
            toolCallId: context.pendingToolCall?.id ?? 'unknown',
            name: context.pendingToolCall?.name ?? 'unknown',
            arguments: context.pendingToolCall?.arguments ?? {},
          }),
          onDone: ({ context, output }) => ({
            target: 'thinking',
            context: {
              pendingToolCall: undefined,
              messages: [
                ...context.messages,
                {
                  role: 'toolResult',
                  toolCallId: output.toolCallId,
                  toolName: output.name,
                  content: output.ok ? output.text : (output.error ?? 'Tool error'),
                  isError: !output.ok,
                  timestamp: Date.now(),
                },
              ],
            },
          }),
        },
      },
      done: {
        type: 'final',
        output: ({ context }) => ({ answer: context.answer, messages: context.messages }),
      },
    },
  });
`;

const INDEX_TEMPLATE = `import { defineMachinePackage } from '@zf/kit';
import { createAgentMachine } from './machine.ts';

export const machinePackage = defineMachinePackage({
  id: '__ID__',
  version: '__VERSION__',
  description: '__DESCRIPTION__',
  createLogic: () => createAgentMachine(),
});

export { createAgentMachine } from './machine.ts';
`;

const TEST_TEMPLATE = `import { createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import { createAgentMachine } from '../src/machine.ts';

describe('__ID__', () => {
  test('executes tool call loop and finishes', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        { text: '', toolCalls: [{ id: 'tc-1', name: 'lookup', arguments: { key: 'status' } }] },
        { text: 'All systems healthy.' },
      ],
      toolHandlers: { lookup: () => ({ text: 'healthy' }) },
    });
    const machine = createAgentMachine().provide({ actors: fake.actors });
    const harness = new MachineTestHarness(machine, {
      input: { prompt: 'Check status', modelRef: 'fake/model' },
    }).start();

    const output = await harness.waitForDone();
    expect(output.answer).toBe('All systems healthy.');
  });
});
`;

export const renderAgentMachine = (ctx: TemplateRenderContext): string =>
  fillTemplate(MACHINE_TEMPLATE, ctx);

export const renderAgentMachineIndex = (ctx: TemplateRenderContext): string =>
  fillTemplate(INDEX_TEMPLATE, ctx);

export const renderAgentMachineTest = (ctx: TemplateRenderContext): string =>
  fillTemplate(TEST_TEMPLATE, ctx);
