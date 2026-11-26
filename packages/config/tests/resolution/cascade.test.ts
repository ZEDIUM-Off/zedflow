import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import {
  AtomicConfigWriter,
  ConfigResolver,
  ConfigValidationError,
  defineConfig,
  JsonConfigLoader,
  parseEnvOverrides,
  parseMachineManifest,
  parseSetFlags,
  redactSensitive,
  ScopePaths,
  settingsFileSchema,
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
  schema: z.object({
    model: z.object({ provider: z.string().min(1), id: z.string().min(1) }),
    thinking: z.enum(['off', 'low', 'medium', 'high']),
    tools: z.array(z.string()),
    maxTurns: z.number().int().positive(),
    token: z.string().optional(),
  }),
  defaults: { thinking: 'off', tools: ['read', 'grep'], maxTurns: 6 },
});

const seedScopeSettings = async (paths: ScopePaths) => {
  const writer = new AtomicConfigWriter();
  await writer.writeJson(paths.settingsFile('global'), {
    model: { provider: 'anthropic', id: 'claude-sonnet-4' },
    thinking: 'low',
    machines: { agent: { maxTurns: 10 } },
  });
  await writer.writeJson(paths.settingsFile('project'), {
    tools: ['+edit', '-grep'],
    machines: { agent: { thinking: 'medium' } },
  });
};

describe('Config end-to-end 7-level cascade', () => {
  test('loads global and project settings, applies env and CLI flags, and preserves provenance', async () => {
    const paths = await makeWorkspace();
    await seedScopeSettings(paths);
    const loader = new JsonConfigLoader();
    const manifest = parseMachineManifest({
      id: 'agent',
      entry: './src/machine.ts',
      defaults: { tools: ['read', 'grep', 'bash'] },
    });
    const globalSettings = await loader.readOptionalSchema(
      paths.settingsFile('global'),
      settingsFileSchema,
      'global',
    );
    const projectSettings = await loader.readOptionalSchema(
      paths.settingsFile('project'),
      settingsFileSchema,
      'project',
    );
    const envOverrides = parseEnvOverrides({ ZF_CONFIG_TOKEN: 'sk-live-secret' });
    const resolved = new ConfigResolver().resolve({
      schema: agentConfig.schema,
      machineId: manifest.id,
      schemaDefaults: agentConfig.defaults,
      machineDefaults: manifest.defaults,
      globalSettings,
      globalSource: paths.settingsFile('global'),
      projectSettings,
      projectSource: paths.settingsFile('project'),
      cliOverrides: { ...envOverrides, ...parseSetFlags(['maxTurns=20']) },
    });
    expect(resolved.value).toEqual({
      model: { provider: 'anthropic', id: 'claude-sonnet-4' },
      thinking: 'medium',
      tools: ['read', 'bash', 'edit'],
      maxTurns: 20,
      token: 'sk-live-secret',
    });
    expect(resolved.provenance['model.id']?.scope).toBe('global');
    expect(resolved.provenance['thinking']?.level).toBe('project-machine');
    expect(resolved.provenance['maxTurns']?.level).toBe('cli-override');
    expect(redactSensitive(resolved.value)).toMatchObject({ token: '[REDACTED]' });
  });

  test('fails with explicit error when no model is supplied across all 7 levels', () => {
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
