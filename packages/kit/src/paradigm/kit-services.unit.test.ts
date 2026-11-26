import { describe, expect, test } from 'vite-plus/test';
import { createActor, setup, toPromise } from 'xstate';
import { RequestAssembler } from '../request/assemble.ts';
import { HistoryElement } from '../request/history-element.ts';
import { ScriptedModelCaller } from '../testing/scripted-model-caller.ts';
import { ScriptedToolExecutor } from '../testing/scripted-tool-executor.ts';
import { createKitActorPlaceholders, createKitActors } from './kit-services.ts';

describe('createKitActors & createKitActorPlaceholders', () => {
  test('wires standard actors via native machine.provide({ actors })', async () => {
    const baseMachine = setup({
      actors: createKitActorPlaceholders(),
    }).createMachine({
      id: 'kit-wired',
      initial: 'calling',
      states: {
        calling: {
          invoke: {
            src: 'modelCall',
            input: {
              modelRef: 'fake/model',
              request: new RequestAssembler([
                new HistoryElement([{ role: 'user', content: 'hi', timestamp: 1 }]),
              ]).assemble(),
            },
            onDone: { target: 'done' },
          },
        },
        done: { type: 'final', output: 'ok' },
      },
    });

    const unprovided = createActor(baseMachine);
    unprovided.start();
    await expect(toPromise(unprovided)).rejects.toThrow(/must be provided/);

    const actors = createKitActors({
      modelCaller: new ScriptedModelCaller([{ text: 'hello' }]),
      toolExecutor: new ScriptedToolExecutor(),
    });
    const wired = createActor(baseMachine.provide({ actors })).start();
    await expect(toPromise(wired)).resolves.toBe('ok');
  });

  test('falls back classifyCall to ModelClassifyCaller and rejects unconfigured imageCall', async () => {
    const actors = createKitActors({
      modelCaller: new ScriptedModelCaller([{ text: '{"label":"yes","confidence":1}' }]),
      toolExecutor: new ScriptedToolExecutor(),
    });
    const classifyActor = createActor(actors.classifyCall, {
      input: { modelRef: 'fake/model', prompt: 'Is this ok?', labels: ['yes', 'no'] },
    }).start();
    const classified = await toPromise(classifyActor);
    expect(classified.label).toBe('yes');

    const imageActor = createActor(actors.imageCall, {
      input: { modelRef: 'fake/img', prompt: 'Draw' },
    }).start();
    await expect(toPromise(imageActor)).rejects.toThrow(/Image caller was not configured/);
  });
});
