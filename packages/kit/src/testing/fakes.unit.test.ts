import { describe, expect, test } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { RequestAssembler } from '../request/assemble.ts';
import { createFakeKitActors } from './fakes.ts';

describe('createFakeKitActors', () => {
  test('builds deterministic zero-network actor implementations for all four kit actor kinds', async () => {
    const fake = createFakeKitActors({
      modelResponses: [{ text: 'model-ok' }],
      classifyResponses: [{ label: 'yes' }],
      imageResponses: [{ text: 'vision-ok' }],
      toolHandlers: { ping: () => ({ text: 'pong' }) },
    });

    const modelRes = await toPromise(
      createActor(fake.actors.modelCall, {
        input: { modelRef: 'fake/m', request: new RequestAssembler().assemble() },
      }).start(),
    );
    const classifyRes = await toPromise(
      createActor(fake.actors.classifyCall, {
        input: { modelRef: 'fake/c', prompt: 'ok?', labels: ['yes', 'no'] },
      }).start(),
    );
    const imageRes = await toPromise(
      createActor(fake.actors.imageCall, {
        input: { modelRef: 'fake/i', prompt: 'see' },
      }).start(),
    );
    const toolRes = await toPromise(
      createActor(fake.actors.toolCall, {
        input: { toolCallId: '1', name: 'ping', arguments: {} },
      }).start(),
    );

    expect(modelRes.text).toBe('model-ok');
    expect(classifyRes.label).toBe('yes');
    expect(imageRes.text).toBe('vision-ok');
    expect(toolRes.text).toBe('pong');
  });
});
