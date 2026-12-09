import { describe, expect, test } from 'vite-plus/test';
import { createActor, createAsyncLogic, setup, toPromise, types } from 'xstate';
import { createClassifyCallActor } from '../actors/classify-call.ts';
import {
  bindKitActors,
  classifyCall,
  imageCall,
  KIT_ACTOR_PLACEHOLDER,
  modelCall,
  toolCall,
} from './bind-kit-actors.ts';

const liveClassify = createClassifyCallActor({
  classify: async () => ({ label: 'yes', raw: 'yes', modelRef: 'fake/model' }),
});
const classifyInput = { modelRef: 'fake/model', prompt: 'OK?', labels: ['yes'] };
const createLeaf = () =>
  setup({ actors: { classifyCall } }).createMachine({
    initial: 'calling',
    states: {
      calling: {
        invoke: { src: 'classifyCall', input: classifyInput, onDone: { target: 'done' } },
      },
      done: { type: 'final', output: 'finished' },
    },
  });

describe('bindKitActors', () => {
  test('tags individual placeholders and fails loudly if each is unbound', async () => {
    expect(modelCall[KIT_ACTOR_PLACEHOLDER]).toBe('modelCall');
    expect(classifyCall[KIT_ACTOR_PLACEHOLDER]).toBe('classifyCall');
    expect(imageCall[KIT_ACTOR_PLACEHOLDER]).toBe('imageCall');
    expect(toolCall[KIT_ACTOR_PLACEHOLDER]).toBe('toolCall');
    const actors = [
      createActor(modelCall, {
        input: {
          modelRef: 'fake/model',
          request: {
            systemPrompt: '',
            messages: [],
            tools: [],
            provenance: [],
          },
        },
      }),
      createActor(classifyCall, { input: classifyInput }),
      createActor(imageCall, { input: { modelRef: 'fake/image', prompt: 'Draw' } }),
      createActor(toolCall, { input: { toolCallId: '1', name: 'echo', arguments: {} } }),
    ];
    for (const actor of actors) {
      await expect(toPromise(actor.start())).rejects.toThrow('bindKitActors(machine, actors)');
    }
  });

  test('binds by tag even under an alias, leaves live and missing actors alone', async () => {
    const custom = createAsyncLogic({ run: async () => 'custom' });
    const machine = setup({
      actors: { alias: classifyCall, modelCall, custom, classifyCall: liveClassify },
    }).createMachine({
      initial: 'calling',
      states: {
        calling: { invoke: { src: 'alias', input: classifyInput, onDone: { target: 'done' } } },
        done: { type: 'final', output: 'ok' },
      },
    });
    const bound = bindKitActors(machine, { classifyCall: liveClassify });
    expect(bound.sources.actors['alias']).toBe(liveClassify);
    expect(bound.sources.actors['modelCall']).toBe(modelCall);
    expect(bound.sources.actors['custom']).toBe(custom);
    expect(bound.sources.actors['classifyCall']).toBe(liveClassify);
    expect(machine.sources.actors['alias']).toBe(classifyCall);
    await expect(toPromise(createActor(bound).start())).resolves.toBe('ok');
    expect(bindKitActors(bound, { classifyCall: liveClassify })).toBe(bound);
    expect(bindKitActors(machine, {})).toBe(machine);
  });

  test('binds root -> child -> grandchild machines without mutating their sources', async () => {
    const grandchild = createLeaf();
    const child = setup({ actors: { grandchild, classifyCall } }).createMachine({
      initial: 'calling',
      states: {
        calling: { invoke: { src: 'grandchild', onDone: { target: 'classifying' } } },
        classifying: {
          invoke: { src: 'classifyCall', input: classifyInput, onDone: { target: 'done' } },
        },
        done: { type: 'final' },
      },
    });
    const root = setup({
      actors: { child, classifyCall },
      schemas: { output: types<string>() },
    }).createMachine({
      initial: 'calling',
      states: {
        calling: { invoke: { src: 'child', onDone: { target: 'classifying' } } },
        classifying: {
          invoke: { src: 'classifyCall', input: classifyInput, onDone: { target: 'done' } },
        },
        done: { type: 'final', output: 'tree finished' },
      },
    });
    const bound: typeof root = bindKitActors(root, { classifyCall: liveClassify });
    await expect(toPromise(createActor(bound).start())).resolves.toBe('tree finished');
    expect(root.sources.actors['child']).toBe(child);
    expect(child.sources.actors['grandchild']).toBe(grandchild);
    expect(grandchild.sources.actors['classifyCall']).toBe(classifyCall);
  });
});
