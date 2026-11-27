import { describe, expect, test } from 'vite-plus/test';
import { ConfigValidationError } from '../schema/errors.ts';
import { parseEnvOverrides, parseSetFlags } from './env-overrides.ts';

describe('env-overrides', () => {
  test('parses nested --set flags with scalar and JSON coercion', () => {
    const parsed = parseSetFlags([
      'model.provider=anthropic',
      'maxTurns=10',
      'verbose=true',
      'tools=["read","grep"]',
    ]);
    expect(parsed).toEqual({
      model: { provider: 'anthropic' },
      maxTurns: 10,
      verbose: true,
      tools: ['read', 'grep'],
    });
  });

  test('rejects malformed --set entries missing an equals sign', () => {
    expect(() => parseSetFlags(['broken'])).toThrowError(ConfigValidationError);
  });

  test('parses ZF_CONFIG_* environment variables using double-underscore nesting', () => {
    const parsed = parseEnvOverrides({
      ZF_CONFIG_MODEL__PROVIDER: 'openai',
      ZF_CONFIG_MODEL__ID: 'gpt-5',
      ZF_CONFIG_DURABLE__MODE: 'ephemeral',
      UNRELATED: 'ignored',
    });
    expect(parsed).toEqual({
      model: { provider: 'openai', id: 'gpt-5' },
      durable: { mode: 'ephemeral' },
    });
  });
});
