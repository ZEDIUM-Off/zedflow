import { fillTemplate, type TemplateRenderContext } from './basic-workflow.ts';

const MACHINE_TEMPLATE = `import {
  createKitActorPlaceholders,
  HistoryElement,
  RequestAssembler,
  SystemPromptElement,
} from '@zf/kit';
import { setup, types } from 'xstate';

export interface ClassifierRouterInput {
  readonly prompt: string;
  readonly modelRef: string;
}

export interface ClassifierRouterContext {
  readonly prompt: string;
  readonly modelRef: string;
  readonly route: string;
  readonly response: string;
}

export interface ClassifierRouterOutput {
  readonly route: string;
  readonly response: string;
}

export const createClassifierRouterMachine = () =>
  setup({
    schemas: {
      input: types<ClassifierRouterInput>(),
      context: types<ClassifierRouterContext>(),
      output: types<ClassifierRouterOutput>(),
    },
    actors: createKitActorPlaceholders(),
  }).createMachine({
    id: '__ID__',
    context: ({ input }) => ({
      prompt: input.prompt,
      modelRef: input.modelRef,
      route: '',
      response: '',
    }),
    initial: 'classifying',
    states: {
      classifying: {
        invoke: {
          src: 'classifyCall',
          input: ({ context }) => ({
            modelRef: context.modelRef,
            prompt: context.prompt,
            labels: ['support', 'engineering'],
          }),
          onDone: ({ output }) => ({
            target: output.label === 'engineering' ? 'engineering' : 'support',
            context: { route: output.label },
          }),
        },
      },
      support: {
        invoke: {
          src: 'modelCall',
          input: ({ context }) => ({
            modelRef: context.modelRef,
            request: new RequestAssembler([
              new SystemPromptElement('Handle customer support inquiries.'),
              new HistoryElement([{ role: 'user', content: context.prompt, timestamp: 0 }]),
            ]).assemble(),
          }),
          onDone: ({ output }) => ({ target: 'done', context: { response: output.text } }),
        },
      },
      engineering: {
        invoke: {
          src: 'modelCall',
          input: ({ context }) => ({
            modelRef: context.modelRef,
            request: new RequestAssembler([
              new SystemPromptElement('Handle technical engineering questions.'),
              new HistoryElement([{ role: 'user', content: context.prompt, timestamp: 0 }]),
            ]).assemble(),
          }),
          onDone: ({ output }) => ({ target: 'done', context: { response: output.text } }),
        },
      },
      done: {
        type: 'final',
        output: ({ context }) => ({ route: context.route, response: context.response }),
      },
    },
  });
`;

const INDEX_TEMPLATE = `import { defineMachinePackage } from '@zf/kit';
import { createClassifierRouterMachine } from './machine.ts';

export const machinePackage = defineMachinePackage({
  id: '__ID__',
  version: '__VERSION__',
  description: '__DESCRIPTION__',
  createLogic: () => createClassifierRouterMachine(),
});

export { createClassifierRouterMachine } from './machine.ts';
`;

const TEST_TEMPLATE = `import { createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import { createClassifierRouterMachine } from '../src/machine.ts';

describe('__ID__', () => {
  test('routes based on classifier label', async () => {
    const fake = createFakeKitActors({
      classifyResponses: [{ label: 'engineering', confidence: 0.95 }],
      modelResponses: [{ text: 'Inspect stack trace.' }],
    });
    const machine = createClassifierRouterMachine().provide({ actors: fake.actors });
    const harness = new MachineTestHarness(machine, {
      input: { prompt: 'TypeError in worker', modelRef: 'fake/model' },
    }).start();

    const output = await harness.waitForDone();
    expect(output).toEqual({ route: 'engineering', response: 'Inspect stack trace.' });
  });
});
`;

export const renderClassifierRouterMachine = (ctx: TemplateRenderContext): string =>
  fillTemplate(MACHINE_TEMPLATE, ctx);

export const renderClassifierRouterIndex = (ctx: TemplateRenderContext): string =>
  fillTemplate(INDEX_TEMPLATE, ctx);

export const renderClassifierRouterTest = (ctx: TemplateRenderContext): string =>
  fillTemplate(TEST_TEMPLATE, ctx);
