import { describe, expect, test } from 'vite-plus/test';
import { ConfigValidationError } from './errors.ts';
import {
  authProfileMapSchema,
  durableSettingsSchema,
  packageSourceObjectSchema,
  packageSourceSchema,
  parseSettingsFile,
} from './settings-schema.ts';

describe('settings-schema', () => {
  test('parses an empty settings file without selecting any default model', () => {
    const parsed = parseSettingsFile({});
    expect(parsed.model).toBeUndefined();
    expect(parsed.durable).toBeUndefined();
    expect(parsed.packages).toBeUndefined();
    expect(parsed.machines).toBeUndefined();
  });

  test('parses model, thinking, tools, durable, auth, packages, and per-machine overrides', () => {
    const parsed = parseSettingsFile({
      model: { provider: 'anthropic', id: 'claude-sonnet-4' },
      thinking: 'medium',
      tools: ['coding', '-bash'],
      durable: { dir: '/tmp/runs', restartLimit: 5 },
      authProfile: 'work',
      auth: { openai: 'work', anthropic: 'personal' },
      packages: [
        'npm:@acme/tools@1.0.0',
        {
          source: 'git:github.com/acme/zf-pack@v2',
          machines: ['agent'],
          tools: ['search'],
        },
      ],
      machines: { agent: { maxTurns: 12 } },
    });
    expect(parsed.model).toEqual({ provider: 'anthropic', id: 'claude-sonnet-4' });
    expect(parsed.durable).toEqual({ mode: 'durable', dir: '/tmp/runs', restartLimit: 5 });
    expect(parsed.authProfile).toBe('work');
    expect(parsed.auth).toEqual({ openai: 'work', anthropic: 'personal' });
    expect(parsed.packages).toEqual([
      'npm:@acme/tools@1.0.0',
      {
        source: 'git:github.com/acme/zf-pack@v2',
        machines: ['agent'],
        tools: ['search'],
      },
    ]);
    expect(parsed.machines?.['agent']).toEqual({ maxTurns: 12 });
  });

  test('validates durableSettingsSchema defaults and constraints', () => {
    expect(durableSettingsSchema.parse({})).toEqual({ mode: 'durable' });
    expect(durableSettingsSchema.parse({ mode: 'ephemeral', restartLimit: 3 })).toEqual({
      mode: 'ephemeral',
      restartLimit: 3,
    });
    expect(() => durableSettingsSchema.parse({ restartLimit: 0 })).toThrow();
    expect(() => durableSettingsSchema.parse({ restartLimit: -2 })).toThrow();
    expect(() => durableSettingsSchema.parse({ restartLimit: 1.5 })).toThrow();
    expect(() => durableSettingsSchema.parse({ mode: 'durable', extra: true })).toThrow();
  });

  test('validates packageSourceSchema string and object forms strictly', () => {
    expect(packageSourceSchema.parse('./local-pkg')).toBe('./local-pkg');
    expect(packageSourceObjectSchema.parse({ source: 'npm:@zf/demo', tools: ['grep'] })).toEqual({
      source: 'npm:@zf/demo',
      tools: ['grep'],
    });
    expect(() => packageSourceSchema.parse('')).toThrow();
    expect(() => packageSourceObjectSchema.parse({ source: '' })).toThrow();
    expect(() => packageSourceObjectSchema.parse({ source: 'npm:a', extra: 1 })).toThrow();
  });

  test('parses categorized packages with machines, tools, and actors', () => {
    const parsed = parseSettingsFile({
      packages: {
        machines: ['git:github.com/acme/zf-flows'],
        tools: [{ source: 'npm:@acme/tools', tools: ['grep'], actors: ['helper'] }],
        actors: ['./local-actors'],
      },
    });
    expect(parsed.packages).toEqual({
      machines: ['git:github.com/acme/zf-flows'],
      tools: [{ source: 'npm:@acme/tools', tools: ['grep'], actors: ['helper'] }],
      actors: ['./local-actors'],
    });
    expect(() => parseSettingsFile({ packages: { invalidCategory: ['npm:x'] } })).toThrowError(
      ConfigValidationError,
    );
  });

  test('validates authProfileMapSchema entries', () => {
    expect(authProfileMapSchema.parse({ openai: 'prod' })).toEqual({ openai: 'prod' });
    expect(() => authProfileMapSchema.parse({ openai: '' })).toThrow();
    expect(() => authProfileMapSchema.parse({ '': 'prod' })).toThrow();
  });

  test('rejects removed storage field, unknown fields, and invalid values', () => {
    expect(() => parseSettingsFile({ storage: { mode: 'durable' } })).toThrowError(
      ConfigValidationError,
    );
    expect(() => parseSettingsFile({ thinking: 'turbo' })).toThrowError(ConfigValidationError);
    expect(() => parseSettingsFile({ unknownKey: 1 })).toThrowError(ConfigValidationError);
    expect(() => parseSettingsFile({ authProfile: '' })).toThrowError(ConfigValidationError);
  });
});
