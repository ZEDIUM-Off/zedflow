import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import {
  authProfileMapSchema,
  ConfigResolver,
  ConfigValidationError,
  defineConfig,
  defineZedflowConfig,
  durableSettingsSchema,
  parseEnvOverrides,
  parseSetFlags,
  parseZedflowConfig,
  readActorReplayPolicy,
  redactSensitive,
  ScopePaths,
  tagActorReplayPolicy,
  toolNameSchema,
  toolReplayPolicySchema,
} from '@zf/config';

const tempDirs: string[] = [];

const makeWorkspace = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-config-business-'));
  tempDirs.push(root);
  return new ScopePaths({ cwd: join(root, 'repo'), globalDir: join(root, 'global') });
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const agentConfig = defineConfig({
  schema: z
    .object({
      model: z.object({ provider: z.string().min(1), id: z.string().min(1) }),
      thinking: z.enum(['off', 'low', 'medium', 'high']),
      tools: z.array(z.string()),
      maxTurns: z.number().int().positive(),
      durable: durableSettingsSchema.optional(),
      authProfile: z.string().min(1).optional(),
      auth: authProfileMapSchema.optional(),
      token: z.string().optional(),
    })
    .strict(),
  defaults: { thinking: 'off', tools: ['read', 'grep', 'bash'], maxTurns: 6 },
});

const createScopeConfigs = (paths: ScopePaths) => ({
  globalConfig: parseZedflowConfig(
    defineZedflowConfig({
      model: { provider: 'anthropic', id: 'claude-sonnet-4' },
      thinking: 'low',
      durable: { mode: 'durable', restartLimit: 4 },
      authProfile: 'default',
      auth: { anthropic: 'work' },
      machines: { agent: { id: 'agent' } },
      machineConfigs: { agent: { maxTurns: 10 } },
    }),
    { file: paths.configFile('global'), scope: 'global' },
  ),
  projectConfig: parseZedflowConfig(
    defineZedflowConfig({
      defaults: { tools: ['+edit', '-grep'] },
      auth: { openai: 'team' },
      machineConfigs: { agent: { thinking: 'medium', durable: { mode: 'ephemeral' } } },
    }),
    { file: paths.configFile('project'), scope: 'project' },
  ),
});

describe('Config end-to-end 4-level cascade', () => {
  test('resolves global and project ZedflowConfig, applies env and CLI flags, and preserves provenance', async () => {
    const paths = await makeWorkspace();
    const { globalConfig, projectConfig } = createScopeConfigs(paths);
    const envOverrides = parseEnvOverrides({ ZF_CONFIG_TOKEN: 'sk-live-secret' });
    const resolved = new ConfigResolver().resolve({
      schema: agentConfig.schema,
      machineId: 'agent',
      schemaDefaults: agentConfig.defaults,
      globalConfig,
      globalSource: paths.configFile('global'),
      projectConfig,
      projectSource: paths.configFile('project'),
      envOverrides,
      cliOverrides: parseSetFlags(['maxTurns=20']),
    });
    expect(resolved.value).toEqual({
      model: { provider: 'anthropic', id: 'claude-sonnet-4' },
      thinking: 'medium',
      tools: ['read', 'bash', 'edit'],
      maxTurns: 20,
      durable: { mode: 'ephemeral', restartLimit: 4 },
      authProfile: 'default',
      auth: { anthropic: 'work', openai: 'team' },
      token: 'sk-live-secret',
    });
    expect(resolved.provenance['model.id']?.scope).toBe('global');
    expect(resolved.provenance['thinking']?.level).toBe('project');
    expect(resolved.provenance['durable.mode']?.level).toBe('project');
    expect(resolved.provenance['durable.restartLimit']?.level).toBe('global');
    expect(resolved.provenance['auth.openai']?.level).toBe('project');
    expect(resolved.provenance['token']?.scope).toBe('env');
    expect(resolved.provenance['maxTurns']?.level).toBe('cli');
    expect(redactSensitive(resolved.value)).toMatchObject({ token: '[REDACTED]' });
  });

  test('resolves config/cache scope paths and validates tool replay policies', async () => {
    const paths = await makeWorkspace();
    expect(paths.configFile('global')).toBe(join(paths.globalDir, 'zedflow.config.ts'));
    expect(paths.configFile('project')).toBe(join(paths.cwd, 'zedflow.config.ts'));
    expect(paths.cacheDir('global')).toBe(join(paths.globalDir, 'cache'));
    expect(paths.cacheDir('project')).toBe(join(paths.projectDir, 'cache'));
    expect(toolNameSchema.parse('readFile')).toBe('readFile');
    expect(toolReplayPolicySchema.parse('safe')).toBe('safe');
    const tagged = tagActorReplayPolicy({ id: 'toolCall' }, 'unsafe');
    expect(readActorReplayPolicy(tagged)).toBe('unsafe');
  });

  test('fails with explicit error when no model is supplied across all 4 levels', () => {
    const resolver = new ConfigResolver();
    expect(() =>
      resolver.resolve({
        schema: agentConfig.schema,
        machineId: 'agent',
        schemaDefaults: agentConfig.defaults,
      }),
    ).toThrowError(ConfigValidationError);
  });
});
