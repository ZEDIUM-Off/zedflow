import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { ConfigValidationError } from '../schema/errors.ts';
import { parseZedflowConfig, zedflowConfigSchema } from '../schema/zedflow-config.ts';
import { ConfigResolver } from './resolver.ts';

const sampleSchema = z.object({
  model: z.object({ provider: z.string(), id: z.string() }),
  thinking: z.enum(['off', 'low', 'medium', 'high']),
  tools: z.array(z.string()),
  maxTurns: z.number().int().positive(),
});

describe('ConfigResolver', () => {
  test('applies all 4 cascade levels in strict precedence order with provenance', () => {
    const resolver = new ConfigResolver();
    const resolved = resolver.resolve({
      schema: sampleSchema,
      machineId: 'agent',
      schemaDefaults: { thinking: 'off', tools: ['read', 'grep', 'bash'], maxTurns: 8 },
      globalConfig: {
        model: { provider: 'openai', id: 'gpt-5' },
        thinking: 'low',
        machines: { agent: { id: 'agent' } },
        machineConfigs: { agent: { maxTurns: 12 } },
      },
      projectConfig: {
        defaults: { tools: ['-bash', '+edit'] },
        machineConfigs: { agent: { thinking: 'medium' } },
      },
      cliOverrides: { thinking: 'high' },
    });
    expect(resolved.value).toEqual({
      model: { provider: 'openai', id: 'gpt-5' },
      thinking: 'high',
      tools: ['read', 'grep', 'edit'],
      maxTurns: 12,
    });
    expect(resolved.provenance['model.provider']?.level).toBe('global');
    expect(resolved.provenance['maxTurns']?.level).toBe('global');
    expect(resolved.provenance['tools']?.level).toBe('project');
    expect(resolved.provenance['thinking']?.level).toBe('cli');
    expect(resolved.provenance['machines']).toBeUndefined();
  });

  test('preserves global durable mode and provenance when the parsed project only sets dir', () => {
    const resolved = new ConfigResolver().resolve({
      schema: zedflowConfigSchema,
      globalConfig: parseZedflowConfig({ durable: { mode: 'ephemeral' } }),
      globalSource: '/home/user/.zedflow/zedflow.config.ts',
      projectConfig: parseZedflowConfig({ durable: { dir: './runs' } }),
      projectSource: '/repo/zedflow.config.ts',
    });

    expect(resolved.value.durable).toEqual({ mode: 'ephemeral', dir: './runs' });
    expect(resolved.provenance['durable.mode']).toMatchObject({
      level: 'global',
      scope: 'global',
      source: '/home/user/.zedflow/zedflow.config.ts',
    });
    expect(resolved.provenance['durable.dir']).toMatchObject({
      level: 'project',
      scope: 'project',
      source: '/repo/zedflow.config.ts',
    });
  });

  test('attaches field provenance to ConfigValidationError when a layer provides invalid data', () => {
    const resolver = new ConfigResolver();
    try {
      resolver.resolve({
        schema: sampleSchema,
        machineId: 'agent',
        globalConfig: { model: { provider: 'openai', id: 'gpt-5' }, thinking: 'low' },
        projectConfig: {
          defaults: { tools: ['read'] },
          machineConfigs: { agent: { maxTurns: -1 } },
        },
        projectSource: '/repo/zedflow.config.ts',
      });
      expect.unreachable('Expected ConfigValidationError');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      const validation = error as ConfigValidationError;
      expect(validation.issues[0]).toMatchObject({
        path: 'maxTurns',
        scope: 'project',
        file: '/repo/zedflow.config.ts',
      });
    }
  });

  test('resolves durable, authProfile, auth, envOverrides, and machineConfigs across 4 levels', () => {
    const runtimeSchema = z
      .object({
        durable: z.object({
          mode: z.enum(['durable', 'ephemeral']),
          dir: z.string(),
          restartLimit: z.number().int().positive(),
        }),
        authProfile: z.string(),
        auth: z.record(z.string(), z.string()),
      })
      .strict();
    const resolved = new ConfigResolver().resolve({
      schema: runtimeSchema,
      machineId: 'agent',
      schemaDefaults: {
        durable: { mode: 'durable', dir: '.zedflow/runs', restartLimit: 3 },
        authProfile: 'default',
        auth: { openai: 'default' },
      },
      globalConfig: {
        durable: { mode: 'durable', dir: '/var/zf/runs' },
        authProfile: 'personal',
        auth: { anthropic: 'personal' },
        machines: { agent: { id: 'agent' } },
        machineConfigs: { agent: { durable: { restartLimit: 6 } } },
      },
      projectConfig: {
        auth: { openai: 'work' },
        machineConfigs: { agent: { authProfile: 'project-agent', durable: { mode: 'ephemeral' } } },
      },
      envOverrides: { durable: { restartLimit: 8 } },
      cliOverrides: { durable: { restartLimit: 10 } },
    });
    expect(resolved.value).toEqual({
      durable: { mode: 'ephemeral', dir: '/var/zf/runs', restartLimit: 10 },
      authProfile: 'project-agent',
      auth: { openai: 'work', anthropic: 'personal' },
    });
    expect(resolved.provenance['durable.dir']?.level).toBe('global');
    expect(resolved.provenance['durable.mode']?.level).toBe('project');
    expect(resolved.provenance['durable.restartLimit']?.level).toBe('cli');
    expect(resolved.provenance['durable.restartLimit']?.scope).toBe('cli');
    expect(resolved.provenance['authProfile']?.level).toBe('project');
    expect(resolved.provenance['auth.openai']?.level).toBe('project');
    expect(resolved.provenance['auth.anthropic']?.level).toBe('global');
    expect(resolved.provenance['machines']).toBeUndefined();
  });
});

describe('ConfigResolver model defaults', () => {
  const schema = z.record(z.string(), z.unknown());

  test('uses the scoped default only when no explicit model overrides the schema default', () => {
    const resolved = new ConfigResolver().resolve({
      schema,
      machineId: 'agent',
      schemaDefaults: { model: { provider: 'builtin', id: 'chat' } },
      globalConfig: {
        defaultModel: 'local/global',
        machineConfigs: { agent: { defaultModel: 'local/global-agent' } },
      },
      projectConfig: {
        defaultModel: 'local/project',
        machineConfigs: { agent: { defaultModel: { provider: 'local', id: 'project-agent' } } },
      },
    });
    expect(resolved.value['model']).toEqual({ provider: 'local', id: 'project-agent' });
    expect(resolved.provenance['model.provider']).toMatchObject({
      level: 'project',
      scope: 'project',
    });
    expect(
      new ConfigResolver().resolve({
        schema,
        schemaDefaults: { model: 'builtin/chat' },
        globalConfig: { model: 'local/explicit' },
        projectConfig: { defaultModel: 'local/default' },
      }).value['model'],
    ).toBe('local/explicit');
  });

  test('CLI model wins over machine defaults and model selection remains explicit', () => {
    const resolved = new ConfigResolver().resolve({
      schema,
      machineId: 'agent',
      schemaDefaults: { model: 'builtin/chat' },
      globalConfig: { modelCatalog: { providers: ['local'] }, defaultModel: 'local/global' },
      projectConfig: {
        machineConfigs: { agent: { defaultModel: 'local/agent', modelSelection: 'fixed' } },
      },
      cliOverrides: { model: 'local/cli' },
    });
    expect(resolved.value).toMatchObject({
      model: 'local/cli',
      modelSelection: 'fixed',
      modelCatalog: { providers: ['local'] },
    });
    expect(resolved.provenance['model']).toMatchObject({ level: 'cli', scope: 'cli' });
    expect(
      new ConfigResolver().resolve({
        schema,
        schemaDefaults: { model: 'builtin/chat' },
        projectConfig: { defaultModel: 'local/default' },
        cliOverrides: { model: { provider: 'local', id: 'explicit' } },
      }).value['model'],
    ).toEqual({ provider: 'local', id: 'explicit' });
  });
});

describe('ConfigResolver model policy intersection', () => {
  const schema = z.record(z.string(), z.unknown());

  test('definition, global, project, env and CLI restrictions only narrow; fixed cannot be relaxed', () => {
    const resolved = new ConfigResolver().resolve({
      schema,
      machineId: 'agent',
      schemaDefaults: {
        model: 'local/a',
        modelSelection: 'fixed',
        modelCatalog: { providers: ['local'], models: ['local/a', 'local/b', 'local/c'] },
      },
      globalConfig: {
        modelCatalog: { providers: ['local', 'remote'], disabled: ['local/b'] },
        machineConfigs: { agent: { modelCatalog: { disabled: ['local/c'] } } },
      },
      projectConfig: {
        defaults: { modelCatalog: { disabled: ['local/d'] }, modelSelection: 'selectable' },
        modelCatalog: { disabled: [] },
        machineConfigs: { agent: { modelCatalog: {} } },
      },
      envOverrides: { modelCatalog: { models: ['local/a', 'local/b', 'remote/a'] } },
      cliOverrides: {
        modelCatalog: { providers: ['local', 'remote'] },
        modelSelection: 'selectable',
      },
    });
    expect(resolved.value).toMatchObject({
      modelSelection: 'fixed',
      modelCatalog: {
        providers: ['local'],
        models: ['local/a', 'local/b'],
        disabled: ['local/b', 'local/c', 'local/d'],
      },
    });
  });

  test('list modifiers and empty allowlists cannot expand catalog policy', () => {
    for (const providers of [[], ['+remote'], ['local', '+remote']]) {
      const resolved = new ConfigResolver().resolve({
        schema,
        globalConfig: { modelCatalog: { providers: ['local'] } },
        projectConfig: { modelCatalog: { providers } },
        cliOverrides: { modelCatalog: {} },
      });
      expect(resolved.value['modelCatalog']).toEqual({
        providers: providers.includes('local') ? ['local'] : [],
      });
    }
  });

  test('definition explicit model is not a schema fallback for defaultModel', () => {
    expect(
      new ConfigResolver().resolve({
        schema,
        schemaDefaults: { model: 'local/explicit' },
        schemaModelExplicit: true,
        globalConfig: { defaultModel: 'local/default' },
      }).value['model'],
    ).toBe('local/explicit');
  });
});

test('keeps global root paths out of resolved machine input', () => {
  const globalConfig = parseZedflowConfig({ roots: { sample: '../private' }, thinking: 'low' });
  expect(globalConfig.roots).toEqual({ sample: '../private' });
  const result = new ConfigResolver().resolve({
    globalConfig,
    schema: z.record(z.string(), z.unknown()),
  });
  expect(result.value).toEqual({ thinking: 'low' });
});

test('strips defaultCommand from resolved machine config and provenance', () => {
  const globalConfig = parseZedflowConfig({
    defaultCommand: ['docs', 'path'],
    thinking: 'low',
  });
  const projectConfig = parseZedflowConfig({
    defaultCommand: ['tui', 'agent', '--ephemeral'],
    thinking: 'high',
  });
  const strictMachineSchema = z.object({ thinking: z.enum(['low', 'high']) }).strict();
  const result = new ConfigResolver().resolve({
    globalConfig,
    projectConfig,
    schema: strictMachineSchema,
  });
  expect(result.value).toEqual({ thinking: 'high' });
  expect(result.provenance['defaultCommand']).toBeUndefined();
});
