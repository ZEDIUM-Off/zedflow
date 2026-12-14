import { describe, expect, test } from 'vite-plus/test';
import { ConfigValidationError } from './errors.ts';
import {
  authProfileMapSchema,
  defaultCommandSchema,
  defineZedflowConfig,
  durableSettingsSchema,
  machineIdSchema,
  modelRefSchema,
  parseZedflowConfig,
  thinkingLevelSchema,
} from './zedflow-config.ts';

describe('zedflow-config', () => {
  test('defineZedflowConfig returns the input config unchanged with full typing', () => {
    const machine = { id: 'custom-flow', transition: () => undefined };
    const config = defineZedflowConfig({
      defaultCommand: ['tui', 'agent', '--ephemeral'],
      model: 'openai/gpt-5',
      thinking: 'medium',
      durable: { dir: '/tmp/runs', restartLimit: 3 },
      machines: { 'custom-flow': machine },
      machineConfigs: { 'custom-flow': { maxTurns: 8 } },
    });
    expect(config.defaultCommand).toEqual(['tui', 'agent', '--ephemeral']);
    expect(config.model).toBe('openai/gpt-5');
    expect(config.machines?.['custom-flow']).toBe(machine);
    expect(config.machineConfigs?.['custom-flow']).toEqual({ maxTurns: 8 });
  });

  test('parses an empty config without selecting any default model', () => {
    const parsed = parseZedflowConfig({});
    expect(parsed.model).toBeUndefined();
    expect(parsed.defaultCommand).toBeUndefined();
    expect(parsed.durable).toBeUndefined();
    expect(parsed.machines).toBeUndefined();
    expect(parsed.machineConfigs).toBeUndefined();
  });

  test('preserves only explicitly declared durable keys when parsing each config file', () => {
    const globalConfig = parseZedflowConfig({ durable: { mode: 'ephemeral' } });
    const projectConfig = parseZedflowConfig({ durable: { dir: './runs' } });

    expect(globalConfig.durable).toEqual({ mode: 'ephemeral' });
    expect(projectConfig.durable).toEqual({ dir: './runs' });
    expect(projectConfig.durable).not.toHaveProperty('mode');
  });

  test('parses model ref, model string, durable, auth, defaults, machines, and machineConfigs', () => {
    class FakeMachine {
      public readonly id = 'review-flow';
      public getLabel(): string {
        return this.id;
      }
    }
    const machineInstance = new FakeMachine();
    const parsed = parseZedflowConfig({
      model: { provider: 'anthropic', id: 'claude-sonnet-4' },
      thinking: 'high',
      durable: { dir: '/tmp/runs', restartLimit: 5 },
      authProfile: 'work',
      auth: { openai: 'work', anthropic: 'personal' },
      defaults: { maxTurns: 6 },
      machines: { 'review-flow': machineInstance },
      machineConfigs: { 'review-flow': { maxTurns: 12 } },
    });
    expect(parsed.model).toEqual({ provider: 'anthropic', id: 'claude-sonnet-4' });
    expect(parsed.durable).toEqual({ dir: '/tmp/runs', restartLimit: 5 });
    expect(parsed.authProfile).toBe('work');
    expect(parsed.auth).toEqual({ openai: 'work', anthropic: 'personal' });
    expect(parsed.defaults).toEqual({ maxTurns: 6 });
    expect(parsed.machines?.['review-flow']).toBe(machineInstance);
    expect(parsed.machineConfigs?.['review-flow']).toEqual({ maxTurns: 12 });

    const withStringModel = parseZedflowConfig({ model: 'anthropic/claude-sonnet-4' });
    expect(withStringModel.model).toBe('anthropic/claude-sonnet-4');
  });

  test('validates shared value schemas strictly', () => {
    expect(machineIdSchema.parse('zf-agent')).toBe('zf-agent');
    expect(() => machineIdSchema.parse('Bad_Id')).toThrow();
    expect(modelRefSchema.parse({ provider: 'openai', id: 'gpt-5' })).toEqual({
      provider: 'openai',
      id: 'gpt-5',
    });
    expect(thinkingLevelSchema.parse('xhigh')).toBe('xhigh');
    expect(durableSettingsSchema.parse({})).toEqual({});
    expect(durableSettingsSchema.parse({ mode: 'ephemeral', restartLimit: 3 })).toEqual({
      mode: 'ephemeral',
      restartLimit: 3,
    });
    expect(() => durableSettingsSchema.parse({ restartLimit: 0 })).toThrow();
    expect(() => durableSettingsSchema.parse({ restartLimit: 1.5 })).toThrow();
    expect(authProfileMapSchema.parse({ openai: 'prod' })).toEqual({ openai: 'prod' });
    expect(() => authProfileMapSchema.parse({ openai: '' })).toThrow();
  });

  test('parses defaultCommand as a frozen argv list without altering payload arguments', () => {
    const argv = ['run', 'agent', '--prompt', '  keep whitespace  ', ''] as const;
    const parsed = parseZedflowConfig({ defaultCommand: argv });
    expect(parsed.defaultCommand).toEqual(argv);
    expect(Object.isFrozen(parsed.defaultCommand)).toBe(true);
    expect(defaultCommandSchema.parse(['tui', 'agent', '--ephemeral'])).toEqual([
      'tui',
      'agent',
      '--ephemeral',
    ]);
  });

  test('rejects invalid defaultCommand values without leaking offending tokens', () => {
    const invalidCases: readonly unknown[] = [
      [],
      [42],
      [''],
      ['   '],
      ['--json'],
      ['-h'],
      ['--secret-flag=supersecret'],
      ['tui agent'],
      [' tui'],
      ['docs', 42],
      'secret-shell-command',
    ];
    for (const candidate of invalidCases) {
      let caught: unknown;
      try {
        parseZedflowConfig({ defaultCommand: candidate });
      } catch (error: unknown) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ConfigValidationError);
      const message = (caught as ConfigValidationError).message;
      expect(message).not.toContain('supersecret');
      expect(message).not.toContain('secret-shell-command');
    }
  });

  test('parses roots and rejects unknown fields, invalid machine ids, and non-object machine entries', () => {
    expect(parseZedflowConfig({ roots: { demo: '../work/demo' } }).roots).toEqual({
      demo: '../work/demo',
    });
    expect(() => parseZedflowConfig({ projects: { demo: '../work/demo' } })).toThrowError(
      ConfigValidationError,
    );
    expect(() => parseZedflowConfig({ packages: ['npm:foo'] })).toThrowError(ConfigValidationError);
    expect(() => parseZedflowConfig({ model: '' })).toThrowError(ConfigValidationError);
    expect(() => parseZedflowConfig({ thinking: 'turbo' })).toThrowError(ConfigValidationError);
    expect(() => parseZedflowConfig({ machines: { Bad_Id: { id: 'ok' } } })).toThrowError(
      ConfigValidationError,
    );
    expect(() => parseZedflowConfig({ machines: { agent: 'not-an-object' } })).toThrowError(
      ConfigValidationError,
    );
    expect(() => parseZedflowConfig({ machines: { agent: { id: '' } } })).toThrowError(
      ConfigValidationError,
    );
    expect(() => parseZedflowConfig({ machineConfigs: { Bad_Id: {} } })).toThrowError(
      ConfigValidationError,
    );
  });
});
