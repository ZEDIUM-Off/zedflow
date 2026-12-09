import { describe, expect, test } from 'vite-plus/test';
import { createActor, setup, toPromise } from 'xstate';
import { RequestAssembler } from '../request/assemble.ts';
import { HistoryElement } from '../request/history-element.ts';
import { ScriptedModelCaller } from '../testing/scripted-model-caller.ts';
import { ScriptedToolExecutor } from '../testing/scripted-tool-executor.ts';
import { modelCall } from './bind-kit-actors.ts';
import { createKitActors } from './kit-services.ts';

describe('createKitActors', () => {
  test('wires standard actors via native machine.provide({ actors })', async () => {
    const baseMachine = setup({
      actors: { modelCall },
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
    await expect(toPromise(unprovided)).rejects.toThrow(/bindKitActors/);

    const actors = createKitActors({
      modelCaller: new ScriptedModelCaller([{ text: 'hello' }]),
      toolExecutor: new ScriptedToolExecutor(),
    });
    const wired = createActor(
      baseMachine.provide({ actors: { modelCall: actors.modelCall } }),
    ).start();
    await expect(toPromise(wired)).resolves.toBe('ok');
  });

  test('falls back classifyCall to ModelClassifyCaller and rejects unconfigured imageCall', async () => {
    const actors = createKitActors({
      modelCaller: new ScriptedModelCaller([{ text: '{"label":"yes","confidence":1}' }]),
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
    const toolActor = createActor(actors.toolCall, {
      input: { toolCallId: '1', name: 'echo', arguments: {} },
    }).start();
    await expect(toPromise(toolActor)).rejects.toThrow(/Tool executor was not configured/);
  });
});
