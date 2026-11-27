import {
  type ClassifierContext,
  type ClassifierOptions,
  type ClassifierResult,
  createProvider,
  CredentialBarrier,
  fauxAssistantMessage,
  fauxProvider,
  ModelRegistry,
} from '@zf/ai';
import { describe, expect, test } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { ScriptedModelCaller } from '../testing/scripted-model-caller.ts';
import { createClassifyCallActor } from './classify-call.ts';
import { PiClassifyCaller } from './pi-classify-call.ts';

type ClassifyHandler = (
  context: ClassifierContext,
  options: ClassifierOptions | undefined,
) => Promise<ClassifierResult>;

const createClassifierProvider = (handler: ClassifyHandler) =>
  createProvider({
    id: 'clsprov',
    auth: {
      apiKey: {
        name: 'test-key',
        resolve: async () => ({ auth: { apiKey: 'fallback-key' }, source: 'test' }),
      },
    },
    models: [
      {
        type: 'classifier',
        id: 'router-1',
        name: 'Router 1',
        api: 'openai-decisions',
        provider: 'clsprov',
        baseUrl: 'https://example.invalid',
        input: ['text'],
        contextWindow: 16_000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
    classifiers: {
      'openai-decisions': {
        classify: async (_model, context, options) => handler(context, options),
      },
    },
  });

const createImageOnlyProvider = () =>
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
        output: ['image'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
    images: {
      'openrouter-images': {
        generateImages: async (model) => ({
          api: model.api,
          provider: model.provider,
          model: model.id,
          output: [],
          stopReason: 'stop',
          timestamp: 1,
        }),
      },
    },
  });

const makeChoiceResult = (
  choice: string,
  confidence: number,
  probabilities: Record<string, number>,
): ClassifierResult => ({
  api: 'openai-decisions',
  provider: 'clsprov',
  model: 'router-1',
  answers: { label: { type: 'choice', choice, confidence, probabilities } },
  stopReason: 'stop',
  timestamp: 1,
});

describe('PiClassifyCaller', () => {
  test('maps native Pi AI classifier choice answer, confidence, probabilities, and raw output', async () => {
    const probabilities = { bug: 0.91, feature: 0.06, question: 0.03 };
    const provider = createClassifierProvider(async () =>
      makeChoiceResult('bug', 0.91, probabilities),
    );
    const registry = new ModelRegistry({ includeBuiltins: false });
    registry.registerProvider(provider);
    const caller = new PiClassifyCaller({ registry });

    const result = await caller.classify({
      modelRef: 'clsprov/router-1',
      prompt: 'Application crashed on startup',
      labels: ['bug', 'feature', 'question'],
    });

    expect(result.label).toBe('bug');
    expect(result.confidence).toBe(0.91);
    expect(result.probabilities).toEqual(probabilities);
    expect(result.modelRef).toBe('clsprov/router-1');
    expect(JSON.parse(result.raw)).toEqual({
      label: { type: 'choice', choice: 'bug', confidence: 0.91, probabilities },
    });
  });

  test('passes state, choice criteria, credentials, temperature, and signal to Pi AI classify()', async () => {
    let seenContext: ClassifierContext | undefined;
    let seenOptions: ClassifierOptions | undefined;
    const provider = createClassifierProvider(async (context, options) => {
      seenContext = context;
      seenOptions = options;
      return makeChoiceResult('bug', 0.91, { bug: 0.91, feature: 0.09 });
    });
    const registry = new ModelRegistry({ includeBuiltins: false });
    registry.registerProvider(provider);
    const credentials = new CredentialBarrier();
    credentials.seal('clsprov', {
      apiKey: 'sealed-cls-key',
      headers: { 'x-trace-scope': 'classifier' },
    });
    const controller = new AbortController();
    const caller = new PiClassifyCaller({ registry, credentials });

    await caller.classify(
      {
        modelRef: 'clsprov/router-1',
        prompt: 'Application crashed on startup',
        labels: ['bug', 'feature'],
        instructions: 'Pick the triage category.',
        context: { severity: 'high', retries: 2, tags: ['crash'] },
        temperature: 0.5,
      },
      { signal: controller.signal },
    );

    expect(seenContext).toEqual({
      state: {
        prompt: 'Application crashed on startup',
        context: { severity: 'high', retries: 2, tags: ['crash'] },
      },
      questions: {
        label: {
          type: 'choice',
          instructions: 'Pick the triage category.',
          criteria: { bug: 'bug', feature: 'feature' },
        },
      },
    });
    expect(seenOptions?.apiKey).toBe('sealed-cls-key');
    expect(seenOptions?.headers).toEqual({ 'x-trace-scope': 'classifier' });
    expect(seenOptions?.signal).toBe(controller.signal);
    expect(seenOptions?.temperature).toBe(0.5);
  });

  test('preserves probabilities through createClassifyCallActor and uses default instructions', async () => {
    let capturedInstructions: string | undefined;
    const provider = createClassifierProvider(async (context) => {
      capturedInstructions = context.questions['label']?.instructions;
      return {
        api: 'openai-decisions',
        provider: 'clsprov',
        model: 'router-1',
        answers: {
          label: {
            type: 'choice',
            choice: 'feature',
            confidence: 0.84,
            probabilities: { bug: 0.16, feature: 0.84 },
          },
        },
        stopReason: 'stop',
        timestamp: 1,
      };
    });
    const registry = new ModelRegistry({ includeBuiltins: false });
    registry.registerProvider(provider);
    const actor = createActor(createClassifyCallActor(new PiClassifyCaller({ registry })), {
      input: {
        modelRef: 'clsprov/router-1',
        prompt: 'Add dark mode toggle',
        labels: ['bug', 'feature'],
      },
    });
    actor.start();

    const result = await toPromise(actor);
    expect(capturedInstructions).toBe('Select the best matching label for the input.');
    expect(result.label).toBe('feature');
    expect(result.confidence).toBe(0.84);
    expect(result.probabilities).toEqual({ bug: 0.16, feature: 0.84 });
  });

  test('throws a credential-sanitized error when classifier stopReason is not stop', async () => {
    const provider = createClassifierProvider(async () => ({
      api: 'openai-decisions',
      provider: 'clsprov',
      model: 'router-1',
      answers: {},
      stopReason: 'error',
      errorMessage: 'Upstream rejected token super-secret-key',
      timestamp: 1,
    }));
    const registry = new ModelRegistry({ includeBuiltins: false });
    registry.registerProvider(provider);
    const credentials = new CredentialBarrier();
    credentials.seal('clsprov', 'super-secret-key');
    const caller = new PiClassifyCaller({ registry, credentials });

    await expect(
      caller.classify({
        modelRef: 'clsprov/router-1',
        prompt: 'Hello',
        labels: ['a', 'b'],
      }),
    ).rejects.toThrow(/Classifier model "clsprov\/router-1" failed \(error\): .*\[REDACTED\]/);
  });

  test('throws when classifier response does not contain a choice answer', async () => {
    const provider = createClassifierProvider(async () => ({
      api: 'openai-decisions',
      provider: 'clsprov',
      model: 'router-1',
      answers: { label: { type: 'bool', probability: 0.7 } },
      stopReason: 'stop',
      timestamp: 1,
    }));
    const registry = new ModelRegistry({ includeBuiltins: false });
    registry.registerProvider(provider);
    const caller = new PiClassifyCaller({ registry });

    await expect(
      caller.classify({ modelRef: 'clsprov/router-1', prompt: 'Hello', labels: ['a', 'b'] }),
    ).rejects.toThrow(/did not return a choice answer/i);
  });

  test('falls back to ModelClassifyCaller for chat models using PiModelCaller or custom fallback', async () => {
    const faux = fauxProvider({
      provider: 'chatprov',
      models: [{ id: 'chat-1', input: ['text'] }],
    });
    faux.setResponses([
      fauxAssistantMessage('{"label":"feature","confidence":0.88,"reasoning":"Requests UI"}'),
    ]);
    const registry = new ModelRegistry({ includeBuiltins: false, providers: [faux.provider] });

    const defaultCaller = new PiClassifyCaller({ registry });
    const defaultResult = await defaultCaller.classify({
      modelRef: 'chatprov/chat-1',
      prompt: 'Please add keyboard shortcuts',
      labels: ['bug', 'feature'],
    });
    expect(defaultResult.label).toBe('feature');
    expect(defaultResult.confidence).toBe(0.88);
    expect(defaultResult.reasoning).toBe('Requests UI');

    const scriptedFallback = new ScriptedModelCaller([
      { text: '{"label":"bug","confidence":0.95}' },
    ]);
    const customCaller = new PiClassifyCaller({ registry, fallbackModelCaller: scriptedFallback });
    const customResult = await customCaller.classify({
      modelRef: 'chatprov/chat-1',
      prompt: 'Crash on exit',
      labels: ['bug', 'feature'],
    });
    expect(customResult.label).toBe('bug');
    expect(customResult.confidence).toBe(0.95);
    expect(scriptedFallback.calls).toHaveLength(1);
  });

  test('rejects image models that do not support classification', async () => {
    const registry = new ModelRegistry({
      includeBuiltins: false,
      providers: [createImageOnlyProvider()],
    });
    const caller = new PiClassifyCaller({ registry });

    await expect(
      caller.classify({
        modelRef: 'imgprov/gen-1',
        prompt: 'Classify this',
        labels: ['a', 'b'],
      }),
    ).rejects.toThrow(
      'Model "imgprov/gen-1" does not support classification (expected classifier or chat model)',
    );
  });
});
