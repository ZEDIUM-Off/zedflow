import { describe, expect, test } from 'vite-plus/test';
import { ConfigValidationError } from './errors.ts';
import {
  authProfileMapSchema,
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
      model: 'openai/gpt-5',
      thinking: 'medium',
      durable: { dir: '/tmp/runs', restartLimit: 3 },
      machines: { 'custom-flow': machine },
      machineConfigs: { 'custom-flow': { maxTurns: 8 } },
    });
    expect(config.model).toBe('openai/gpt-5');
    expect(config.machines?.['custom-flow']).toBe(machine);
    expect(config.machineConfigs?.['custom-flow']).toEqual({ maxTurns: 8 });
  });

  test('parses an empty config without selecting any default model', () => {
    const parsed = parseZedflowConfig({});
    expect(parsed.model).toBeUndefined();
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
