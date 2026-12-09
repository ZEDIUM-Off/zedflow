import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { createFakeKitActors, KIT_ACTOR_PLACEHOLDER } from '@zf/kit';
import { StateMachine } from 'xstate';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { MachineCatalog } from '../discovery/catalog.ts';
import { CliPresenter } from '../output/presenter.ts';
import { RunRuntimeBuilder } from './run-runtime.ts';
import { buildMachineInput, parseModelFlag } from './run-options.ts';

const dirs: string[] = [];
const makeContext = async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-run-runtime-'));
  dirs.push(root);
  const paths = new ScopePaths({ cwd: join(root, 'project'), globalDir: join(root, 'global') });
  await mkdir(paths.cwd, { recursive: true });
  await mkdir(paths.globalDir, { recursive: true });
  return {
    paths,
    presenter: new CliPresenter(),
    env: {},
    kitActors: createFakeKitActors({ modelResponses: [] }).actors,
  };
};

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('RunRuntimeBuilder', () => {
  test('uses schema model defaults and CLI overrides without implicit tools', async () => {
    const ctx = await makeContext();
    const entry = await new MachineCatalog(ctx.paths).get('agent');
    if (entry === undefined) {
      throw new Error('Expected builtin agent');
    }
    const flags = parseCliArgs([
      'run',
      'agent',
      '--model',
      'openai/test',
      '--thinking',
      'medium',
      '--ephemeral',
      '--prompt',
      'hello',
    ]).flags;
    const env = await new RunRuntimeBuilder().prepare(ctx, entry, flags);
    expect(env.ephemeral).toBe(true);
    expect(env.configSchema?.safeParse({}).success).toBe(true);
    expect(env.tools).toEqual([]);
    expect(env.config).toMatchObject({
      model: { provider: 'openai', id: 'test' },
      thinking: 'medium',
      maxTurns: 12,
    });
    expect(buildMachineInput(env, flags)).toMatchObject({ prompt: 'hello', tools: [] });
    expect(parseModelFlag('openai/gpt')).toEqual({ provider: 'openai', id: 'gpt' });
    expect(() => parseModelFlag('invalid')).toThrow(/Invalid --model/);
    const defaults = await new RunRuntimeBuilder().prepare(
      ctx,
      entry,
      parseCliArgs(['run', 'agent']).flags,
    );
    expect(defaults.config['model']).toBe('anthropic/claude-sonnet-4-5');
  });

  test('resolves TS durable settings and binds nested machine actors recursively', async () => {
    const ctx = await makeContext();
    const dir = join(ctx.paths.cwd, 'custom-runs');
    await writeFile(
      ctx.paths.configFile('project'),
      `
import { createMachine } from 'xstate';
import { agentMachine } from '@zf/machines';
import { createReadTool } from '@zf/tools';
const child = agentMachine.configure({ tools: [createReadTool(${JSON.stringify(ctx.paths.cwd)})] });
const parent = createMachine({ id: 'parent', initial: 'idle', states: { idle: {} } }).provide({ actors: { child } });
export default { durable: { mode: 'ephemeral', dir: ${JSON.stringify(dir)}, restartLimit: 6 }, machines: { parent } };`,
    );
    const entry = await new MachineCatalog(ctx.paths).get('parent');
    if (entry === undefined) {
      throw new Error('Expected parent');
    }
    const env = await new RunRuntimeBuilder().prepare(
      ctx,
      entry,
      parseCliArgs(['run', 'parent', '--tools', 'read']).flags,
    );
    expect(env).toMatchObject({ ephemeral: true, runsDir: dir, restartLimit: 6 });
    expect(env.tools.map((tool) => tool.name)).toEqual(['read']);
    expect(env.logic).toBeInstanceOf(StateMachine);
    if (!(env.logic instanceof StateMachine)) {
      throw new Error('Expected StateMachine');
    }
    const child = env.logic.sources.actors['child'];
    if (!(child instanceof StateMachine)) {
      throw new Error('Expected child');
    }
    expect(child.sources.actors['modelCall']).toBe(ctx.kitActors.modelCall);
    expect(Reflect.has(ctx.kitActors.modelCall, KIT_ACTOR_PLACEHOLDER)).toBe(false);
    await expect(
      new RunRuntimeBuilder().prepare(
        ctx,
        entry,
        parseCliArgs(['run', 'parent', '--tools', 'bash']).flags,
      ),
    ).rejects.toThrow(/Unknown declared tool/);
  });
});
