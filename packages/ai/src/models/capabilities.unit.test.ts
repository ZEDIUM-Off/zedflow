import type { ClassifierModel, ImageModel, Model } from '@earendil-works/pi-ai';
import { describe, expect, test } from 'vite-plus/test';
import { inferModelCapabilities, supportsCapability, supportsImageInput } from './capabilities.ts';

const baseCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const chatModel: Model<'openai-completions'> = {
  id: 'gpt-4o',
  name: 'GPT-4o',
  api: 'openai-completions',
  provider: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  reasoning: false,
  input: ['text', 'image'],
  cost: baseCost,
  contextWindow: 128_000,
  maxTokens: 16_384,
};

const imageModel: ImageModel<'openrouter-images'> = {
  type: 'image',
  id: 'flux-1',
  name: 'Flux 1',
  api: 'openrouter-images',
  provider: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  input: ['text'],
  output: ['image'],
  cost: baseCost,
};

const classifierModel: ClassifierModel<'openai-decisions'> = {
  type: 'classifier',
  id: 'gpt-classifier',
  name: 'Classifier',
  api: 'openai-decisions',
  provider: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  input: ['text'],
  cost: baseCost,
  contextWindow: 16_384,
};

describe('model capabilities', () => {
  test('infers chat, image, and classify capabilities from Pi model types', () => {
    expect(inferModelCapabilities(chatModel)).toEqual(['chat']);
    expect(inferModelCapabilities(imageModel)).toEqual(['image']);
    expect(inferModelCapabilities(classifierModel)).toEqual(['classify']);
  });

  test('checks capability support and multimodal image input', () => {
    expect(supportsCapability(chatModel, 'chat')).toBe(true);
    expect(supportsCapability(chatModel, 'image')).toBe(false);
    expect(supportsCapability(imageModel, 'image')).toBe(true);
    expect(supportsCapability(classifierModel, 'classify')).toBe(true);

    expect(supportsImageInput(chatModel)).toBe(true);
    expect(supportsImageInput(classifierModel)).toBe(false);
  });
});
