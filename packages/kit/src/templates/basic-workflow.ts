export interface TemplateRenderContext {
  readonly id: string;
  readonly version: string;
  readonly description: string;
  readonly packageName: string;
}

export const fillTemplate = (template: string, ctx: TemplateRenderContext): string =>
  template
    .replaceAll('__ID__', ctx.id)
    .replaceAll('__VERSION__', ctx.version)
    .replaceAll('__DESCRIPTION__', ctx.description)
    .replaceAll('__PACKAGE_NAME__', ctx.packageName);

const MACHINE_TEMPLATE = `import {
  createKitActorPlaceholders,
  HistoryElement,
  RequestAssembler,
  SystemPromptElement,
} from '@zf/kit';
import { setup, types } from 'xstate';

export interface BasicWorkflowInput {
  readonly prompt: string;
  readonly modelRef: string;
}

export interface BasicWorkflowContext {
  readonly prompt: string;
  readonly modelRef: string;
  readonly answer: string;
}

export interface BasicWorkflowOutput {
  readonly answer: string;
}

export const createBasicWorkflowMachine = () =>
  setup({
    schemas: {
      input: types<BasicWorkflowInput>(),
      context: types<BasicWorkflowContext>(),
      output: types<BasicWorkflowOutput>(),
    },
    actors: createKitActorPlaceholders(),
  }).createMachine({
    id: '__ID__',
    context: ({ input }) => ({
      prompt: input.prompt,
      modelRef: input.modelRef,
      answer: '',
    }),
    initial: 'generating',
    states: {
      generating: {
        invoke: {
          src: 'modelCall',
          input: ({ context }) => ({
            modelRef: context.modelRef,
            request: new RequestAssembler([
              new SystemPromptElement('You are a concise workflow assistant.'),
              new HistoryElement([{ role: 'user', content: context.prompt, timestamp: 0 }]),
            ]).assemble(),
          }),
          onDone: ({ output }) => ({
            target: 'completed',
            context: { answer: output.text },
          }),
        },
      },
      completed: {
        type: 'final',
        output: ({ context }) => ({ answer: context.answer }),
      },
    },
  });
`;

const INDEX_TEMPLATE = `import { defineMachinePackage } from '@zf/kit';
import { createBasicWorkflowMachine } from './machine.ts';

export const machinePackage = defineMachinePackage({
  id: '__ID__',
  version: '__VERSION__',
  description: '__DESCRIPTION__',
  createLogic: () => createBasicWorkflowMachine(),
});

export { createBasicWorkflowMachine } from './machine.ts';
`;

const TEST_TEMPLATE = `import { createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import { createBasicWorkflowMachine } from '../src/machine.ts';

describe('__ID__', () => {
  test('completes with scripted model output', async () => {
    const fake = createFakeKitActors({
      modelResponses: [{ text: 'Workflow completed.' }],
    });
    const machine = createBasicWorkflowMachine().provide({ actors: fake.actors });
    const harness = new MachineTestHarness(machine, {
      input: { prompt: 'Summarize status', modelRef: 'fake/model' },
    }).start();

    const output = await harness.waitForDone();
    expect(output).toEqual({ answer: 'Workflow completed.' });
  });
});
`;

export const renderBasicWorkflowMachine = (ctx: TemplateRenderContext): string =>
  fillTemplate(MACHINE_TEMPLATE, ctx);

export const renderBasicWorkflowIndex = (ctx: TemplateRenderContext): string =>
  fillTemplate(INDEX_TEMPLATE, ctx);

export const renderBasicWorkflowTest = (ctx: TemplateRenderContext): string =>
  fillTemplate(TEST_TEMPLATE, ctx);
