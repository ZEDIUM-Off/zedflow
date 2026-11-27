import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthFileStorage } from '@zf/ai';
import { ScopePaths } from '@zf/config';
import { createFakeKitActors } from '@zf/kit';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { MachineCatalog } from '../discovery/catalog.ts';
import { TsModuleLoader } from '../loader/ts-loader.ts';
import { CliPresenter } from '../output/presenter.ts';
import { buildMachineInput, parseModelFlag, RunRuntimeBuilder } from './run-runtime.ts';

const dirs: string[] = [];

const makePaths = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-run-rt-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  return new ScopePaths({ cwd, globalDir });
};

const writePingTool = async (paths: ScopePaths): Promise<void> => {
  const toolDir = join(paths.toolsDir('project'), 'ping');
  await mkdir(toolDir, { recursive: true });
  await writeFile(
    join(toolDir, 'index.ts'),
    `export const tool = {
      name: 'ping_tool',
      label: 'ping_tool',
      description: 'Ping',
      replay: 'safe',
      parameters: { type: 'object', properties: {} },
      execute: async () => ({ content: [{ type: 'text', text: 'pong' }] }),
    };`,
    'utf8',
  );
  await writeFile(
    join(toolDir, 'tool.zf.json'),
    JSON.stringify({ name: 'ping_tool', description: 'Ping', entry: './index.ts', replay: 'safe' }),
    'utf8',
  );
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('RunRuntimeBuilder', () => {
  test('parses --model flags and rejects malformed references', () => {
    expect(parseModelFlag('openai/gpt-4o')).toEqual({ provider: 'openai', id: 'gpt-4o' });
    expect(() => parseModelFlag('invalid')).toThrow(/Invalid --model/);
  });

  test('prepares runtime environment with injected actors and builds machine input', async () => {
    const paths = await makePaths();
    const entry = await new MachineCatalog(paths).get('agent');
    expect(entry).toBeDefined();
    if (entry === undefined) {
      return;
    }
    const fake = createFakeKitActors({ modelResponses: [{ text: 'hi' }] });
    const parsed = parseCliArgs([
      'run',
      'agent',
      '--model',
      'openai/gpt-4o',
      '--thinking',
      'medium',
      '--tools',
      'read,grep',
      '--ephemeral',
    ]);
    const env = await new RunRuntimeBuilder().prepare(
      { paths, presenter: new CliPresenter(), env: {}, kitActors: fake.actors },
      entry,
      parsed.flags,
      new TsModuleLoader(),
    );

    expect(env.ephemeral).toBe(true);
    expect(env.toolRegistry.getReplayPolicy('read')).toBe('safe');
    expect(env.toolRegistry.getReplayPolicy('bash')).toBe('unsafe');
    expect(env.config).toMatchObject({
      model: { provider: 'openai', id: 'gpt-4o' },
      thinking: 'medium',
      tools: ['read', 'grep'],
    });
    expect(buildMachineInput('agent', env, parsed.flags, true)['modelRef']).toBe('openai/gpt-4o');
  });

  test('enforces model input only for agent machine', async () => {
    const paths = await makePaths();
    const entry = await new MachineCatalog(paths).get('agent');
    expect(entry).toBeDefined();
    if (entry === undefined) {
      return;
    }
    const fake = createFakeKitActors({ modelResponses: [{ text: 'hi' }] });
    const parsed = parseCliArgs(['run', 'agent', '--ephemeral']);
    const env = await new RunRuntimeBuilder().prepare(
      { paths, presenter: new CliPresenter(), env: {}, kitActors: fake.actors },
      entry,
      parsed.flags,
      new TsModuleLoader(),
    );

    expect(() => buildMachineInput('agent', env, parsed.flags, false)).toThrow(/requires a model/);
    expect(buildMachineInput('agent', env, parsed.flags, true)['model']).toEqual({
      provider: 'fake',
      id: 'scripted',
    });
    expect(buildMachineInput('custom-flow', env, parsed.flags, false)['model']).toBeUndefined();
  });

  test('resolves durable settings, custom tools, and wires all four live kit actors', async () => {
    const paths = await makePaths();
    const customRunsDir = join(paths.cwd, 'custom-runs');
    await mkdir(join(paths.cwd, '.zedflow'), { recursive: true });
    await writeFile(
      paths.settingsFile('project'),
      JSON.stringify({
        durable: { mode: 'ephemeral', dir: customRunsDir, restartLimit: 6 },
        authProfile: 'work',
        auth: { openai: 'corp' },
      }),
      'utf8',
    );
    await new AuthFileStorage(paths.authFile('global')).set('openai@corp', {
      type: 'api_key',
      key: 'sk-corp-key',
    });
    await writePingTool(paths);

    const entry = await new MachineCatalog(paths).get('agent');
    if (entry === undefined) {
      throw new Error('Expected builtin agent machine');
    }
    const env = await new RunRuntimeBuilder().prepare(
      { paths, presenter: new CliPresenter(), env: {} },
      entry,
      parseCliArgs(['run', 'agent']).flags,
      new TsModuleLoader(true),
    );
    expect(env).toMatchObject({ ephemeral: true, runsDir: customRunsDir, restartLimit: 6 });
    expect(env.toolRegistry.getReplayPolicy('ping_tool')).toBe('safe');

    const logic = env.logic as unknown as {
      readonly sources?: { readonly actors?: Record<string, unknown> };
    };
    expect(Object.keys(logic.sources?.actors ?? {}).sort()).toEqual([
      'classifyCall',
      'imageCall',
      'modelCall',
      'toolCall',
    ]);
  });
});
