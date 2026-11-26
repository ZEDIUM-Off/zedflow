import { describe, expect, test } from 'vite-plus/test';
import { ConfigValidationError } from './errors.ts';
import { parseSettingsFile } from './settings-schema.ts';

describe('settings-schema', () => {
  test('parses an empty settings file without selecting any default model', () => {
    const parsed = parseSettingsFile({});
    expect(parsed.model).toBeUndefined();
    expect(parsed.machines).toBeUndefined();
  });

  test('parses model, thinking, tools, storage, and per-machine overrides', () => {
    const parsed = parseSettingsFile({
      model: { provider: 'anthropic', id: 'claude-sonnet-4' },
      thinking: 'medium',
      tools: ['coding', '-bash'],
      storage: { mode: 'durable' },
      machines: { agent: { maxTurns: 12 } },
    });
    expect(parsed.model).toEqual({ provider: 'anthropic', id: 'claude-sonnet-4' });
    expect(parsed.machines?.['agent']).toEqual({ maxTurns: 12 });
  });

  test('rejects unknown fields or invalid thinking levels', () => {
    expect(() => parseSettingsFile({ thinking: 'turbo' })).toThrowError(ConfigValidationError);
    expect(() => parseSettingsFile({ unknownKey: 1 })).toThrowError(ConfigValidationError);
  });
});
