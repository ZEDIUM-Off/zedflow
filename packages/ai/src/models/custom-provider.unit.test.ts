import { fauxProvider, getModelType } from '@earendil-works/pi-ai';
import { describe, expect, test } from 'vite-plus/test';
import { buildCustomProvider, mergeProviderConfig } from './custom-provider.ts';

describe('custom-provider', () => {
  test('builds a custom Pi Provider with chat, image, and classifier models', async () => {
    const provider = buildCustomProvider('local', {
      name: 'Local Gateway',
      baseUrl: 'http://localhost:8080/v1',
      api: 'openai-completions',
      authHeader: false,
      headers: { 'x-gateway': 'local' },
      models: [
        { id: 'chat-1', reasoning: true, contextWindow: 64_000, maxTokens: 4_096 },
        { id: 'img-1', type: 'image', output: ['image', 'text'] },
        { id: 'cls-1', type: 'classifier', contextWindow: 8_192 },
      ],
    });

    expect(provider.id).toBe('local');
    expect(provider.name).toBe('Local Gateway');
    expect(provider.baseUrl).toBe('http://localhost:8080/v1');
    expect(provider.getModels().map((model) => model.id)).toEqual(['chat-1']);
    expect((provider.getAllModels?.() ?? []).map((model) => getModelType(model))).toEqual([
      'chat',
      'image',
      'classifier',
    ]);

    const auth = await provider.auth.apiKey?.resolve({
      ctx: { env: async () => undefined, fileExists: async () => false },
      signal: new AbortController().signal,
    });
    expect(auth).toEqual({ auth: {}, source: 'keyless' });
  });

  test('merges baseUrl, headers, and model overrides into an existing provider', () => {
    const faux = fauxProvider({
      provider: 'faux',
      models: [{ id: 'faux-1', name: 'Faux One' }],
    });
    const merged = mergeProviderConfig(faux.provider, {
      baseUrl: 'https://proxy.example.com/v1',
      headers: { 'x-proxy': 'true' },
      models: [{ id: 'faux-2', name: 'Faux Two', reasoning: true }],
    });

    expect(merged.baseUrl).toBe('https://proxy.example.com/v1');
    expect(merged.headers).toMatchObject({ 'x-proxy': 'true' });
    const models = merged.getAllModels?.() ?? [];
    expect(models.map((model) => model.id)).toEqual(['faux-1', 'faux-2']);
    expect(models[0]?.baseUrl).toBe('https://proxy.example.com/v1');
    expect(models[0]?.headers).toMatchObject({ 'x-proxy': 'true' });
  });
});
