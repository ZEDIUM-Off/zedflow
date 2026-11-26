import { ConfigValidationError } from '@zf/config';
import { describe, expect, test } from 'vite-plus/test';
import { parseModelsConfig } from './models-config.ts';

describe('parseModelsConfig', () => {
  test('parses valid Pi-style models.json with custom providers and models', () => {
    const parsed = parseModelsConfig({
      providers: {
        local: {
          name: 'Local Server',
          baseUrl: 'http://localhost:11434/v1',
          api: 'openai-completions',
          apiKey: '$LOCAL_KEY',
          authHeader: false,
          headers: { 'x-client': 'zedflow' },
          models: [
            {
              id: 'llama-3.3',
              name: 'Llama 3.3',
              type: 'chat',
              reasoning: true,
              input: ['text', 'image'],
              contextWindow: 131072,
              maxTokens: 8192,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              headers: { 'x-model': 'llama' },
            },
          ],
        },
      },
    });

    expect(parsed.providers['local']).toEqual({
      name: 'Local Server',
      baseUrl: 'http://localhost:11434/v1',
      api: 'openai-completions',
      apiKey: '$LOCAL_KEY',
      authHeader: false,
      headers: { 'x-client': 'zedflow' },
      models: [
        {
          id: 'llama-3.3',
          name: 'Llama 3.3',
          type: 'chat',
          reasoning: true,
          input: ['text', 'image'],
          contextWindow: 131072,
          maxTokens: 8192,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          headers: { 'x-model': 'llama' },
        },
      ],
    });
  });

  test('throws ConfigValidationError with context when top-level or providers shape is invalid', () => {
    expect(() =>
      parseModelsConfig('not-an-object', { file: '/tmp/models.json', scope: 'project' }),
    ).toThrow(ConfigValidationError);

    try {
      parseModelsConfig({ providers: 'bad' }, { file: '/tmp/models.json', scope: 'global' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      const validation = error as ConfigValidationError;
      expect(validation.issues[0]).toMatchObject({
        path: 'providers',
        file: '/tmp/models.json',
        scope: 'global',
      });
    }
  });

  test('collects field-level validation issues for invalid model entries', () => {
    try {
      parseModelsConfig({
        providers: {
          custom: {
            authHeader: 'yes',
            headers: { bad: 42 },
            models: [
              {
                id: 'bad-model',
                type: 'audio',
                reasoning: 'nope',
                contextWindow: -10,
                input: ['video'],
                cost: { input: -1, output: 0, cacheRead: 0, cacheWrite: 0 },
              },
            ],
          },
        },
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      const paths = (error as ConfigValidationError).issues.map((issue) => issue.path);
      expect(paths).toContain('providers.custom.authHeader');
      expect(paths).toContain('providers.custom.headers.bad');
      expect(paths).toContain('providers.custom.models[0].type');
      expect(paths).toContain('providers.custom.models[0].reasoning');
      expect(paths).toContain('providers.custom.models[0].contextWindow');
      expect(paths).toContain('providers.custom.models[0].input');
      expect(paths).toContain('providers.custom.models[0].cost');
    }
  });
});
