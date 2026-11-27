import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    const input = buildMachineInput('agent', env, parsed.flags, true);
    expect(input['modelRef']).toBe('openai/gpt-4o');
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
});
