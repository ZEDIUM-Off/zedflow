import {
  createProvider,
  CredentialBarrier,
  fauxAssistantMessage,
  fauxProvider,
  ModelRegistry,
} from '@zf/ai';
import { describe, expect, test } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { createImageCallActor, PiImageCaller } from './image-call.ts';

const createImageGenProvider = () =>
  createProvider({
    id: 'imgprov',
    auth: {
      apiKey: {
        name: 'test-key',
        resolve: async () => ({ auth: { apiKey: 'k' }, source: 'test' }),
      },
    },
    models: [
      {
        type: 'image',
        id: 'gen-1',
        name: 'Gen 1',
        api: 'openrouter-images',
        provider: 'imgprov',
        baseUrl: 'https://example.invalid',
        input: ['text'],
        output: ['image', 'text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
    images: {
      'openrouter-images': {
        generateImages: async (model) => ({
          api: model.api,
          provider: model.provider,
          model: model.id,
          output: [
            { type: 'text', text: 'Generated.' },
            { type: 'image', mimeType: 'image/png', data: 'AAAA' },
          ],
          stopReason: 'stop',
          timestamp: 1,
        }),
      },
    },
  });

describe('PiImageCaller & createImageCallActor', () => {
  test('executes multimodal vision chat models when supportsImageInput is true', async () => {
    const faux = fauxProvider({
      provider: 'vision',
      models: [{ id: 'vl-1', input: ['text', 'image'] }],
    });
    faux.setResponses([fauxAssistantMessage('Image shows a diagram with token secret-xyz')]);
    const credentials = new CredentialBarrier();
    credentials.seal('vision', 'secret-xyz');
    const registry = new ModelRegistry({ includeBuiltins: false, providers: [faux.provider] });
    const actor = createActor(createImageCallActor(new PiImageCaller({ registry, credentials })), {
      input: {
        modelRef: 'vision/vl-1',
        prompt: 'Describe this image',
        images: [{ mimeType: 'image/png', data: 'AQID' }],
      },
    });
    actor.start();

    const result = await toPromise(actor);
    expect(result.text).toBe('Image shows a diagram with token [REDACTED]');
    expect(result.modelRef).toBe('vision/vl-1');
    expect(typeof result.usage?.inputTokens).toBe('number');
    expect(typeof result.usage?.outputTokens).toBe('number');
    expect(typeof result.usage?.costUsd).toBe('number');
  });

  test('executes dedicated image generation models and rejects text-only models', async () => {
    const textOnly = fauxProvider({
      provider: 'textonly',
      models: [{ id: 't1', input: ['text'] }],
    });
    const registry = new ModelRegistry({
      includeBuiltins: false,
      providers: [createImageGenProvider(), textOnly.provider],
    });
    const caller = new PiImageCaller({ registry });

    const generated = await caller.call({ modelRef: 'imgprov/gen-1', prompt: 'Draw a circle' });
    expect(generated.images).toEqual([{ mimeType: 'image/png', data: 'AAAA' }]);
    expect(generated.text).toBe('Generated.');

    await expect(
      caller.call({ modelRef: 'textonly/t1', prompt: 'Describe image' }),
    ).rejects.toThrow(/does not support image/i);
  });
});
