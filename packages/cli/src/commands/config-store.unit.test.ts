import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { TsModuleLoader } from '../loader/ts-loader.ts';
import { CliPresenter } from '../output/presenter.ts';
import { ConfigDocumentStore } from './config-store.ts';

const dirs: string[] = [];
const makeContext = async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-config-store-'));
  dirs.push(root);
  const paths = new ScopePaths({ cwd: join(root, 'project'), globalDir: join(root, 'global') });
  await mkdir(paths.cwd, { recursive: true });
  await mkdir(paths.globalDir, { recursive: true });
  return { paths, presenter: new CliPresenter(), env: {} };
};

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('ConfigDocumentStore', () => {
  test('passes the project cache directory while loading scoped configs', async () => {
    const ctx = await makeContext();
    const load = vi
      .spyOn(TsModuleLoader.prototype, 'loadZedflowConfig')
      .mockResolvedValue(undefined);
    try {
      const store = new ConfigDocumentStore();
      await store.resolveCurrent(ctx, parseCliArgs(['config', 'inspect']), 'agent');
      await store.validateAll(ctx, 'agent');
      expect(load).toHaveBeenCalledWith(
        ctx.paths.configFile('global'),
        'global',
        ctx.paths.cacheDir('project'),
      );
      expect(load).toHaveBeenCalledWith(
        ctx.paths.configFile('project'),
        'project',
        ctx.paths.cacheDir('project'),
      );
    } finally {
      load.mockRestore();
    }
  });

  test('resolves schema defaults < global < project < env/CLI and preserves provenance', async () => {
    const ctx = await makeContext();
    const store = new ConfigDocumentStore();
    const parsed = parseCliArgs(['config', 'inspect']);
    expect((await store.resolveCurrent(ctx, parsed, 'agent')).value['maxTurns']).toBe(12);
    await writeFile(
      ctx.paths.configFile('global'),
      `export default { thinking: 'low', machineConfigs: { agent: { maxTurns: 3 } } };`,
    );
    await writeFile(
      ctx.paths.configFile('project'),
      `export default { thinking: 'high', machineConfigs: { agent: { maxTurns: 5 } } };`,
    );
    const resolved = await store.resolveCurrent(ctx, parsed, 'agent');
    expect(resolved.value).toMatchObject({ thinking: 'high', maxTurns: 5 });
    expect(resolved.provenance['maxTurns']).toMatchObject({ level: 'project', scope: 'project' });
    const cli = await store.resolveCurrent(
      { ...ctx, env: { ZEDFLOW_THINKING: 'medium' } },
      parseCliArgs(['config', 'inspect', '--set', 'thinking=off']),
      'agent',
    );
    expect(cli.value['thinking']).toBe('off');
    expect(cli.provenance['thinking']).toMatchObject({ level: 'cli', scope: 'cli' });
    await expect(store.resolveCurrent(ctx, parsed, 'unknown')).rejects.toThrow(/not found/);
  });

  test('reports invalid root configs, load errors and machine schemas as structured issues', async () => {
    const ctx = await makeContext();
    const store = new ConfigDocumentStore();
    expect(await store.validateAll(ctx)).toEqual([]);
    await writeFile(ctx.paths.configFile('global'), `export default { thinking: 'invalid' };`);
    await writeFile(ctx.paths.configFile('project'), `throw new Error('bad config');`);
    expect(await store.validateAll(ctx)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'thinking', code: 'invalid_value' }),
        expect.objectContaining({ code: 'load_error', message: 'bad config' }),
      ]),
    );
    await writeFile(ctx.paths.configFile('global'), 'export default {};');
    await writeFile(
      ctx.paths.configFile('project'),
      `export default { machineConfigs: { agent: { maxTurns: -1 } } };`,
    );
    expect(await store.validateAll(ctx, 'agent')).toEqual([
      expect.objectContaining({ path: 'maxTurns', code: 'too_small' }),
    ]);
    expect(await store.validateAll(ctx, 'unknown')).toEqual([
      expect.objectContaining({ code: 'load_error', message: 'Requested machine not found' }),
    ]);
  });
  test('validates explicit package schemas and includes Zod-only defaults in provenance', async () => {
    const ctx = await makeContext();
    const file = ctx.paths.configFile('project');
    const source = `import { defineConfig } from '@zf/config';
import { defineMachinePackage } from '@zf/kit';
import { createMachine } from 'xstate';
import { z } from 'zod';
const custom = defineMachinePackage({ id: 'custom', description: 'Custom schema',
config: defineConfig({ schema: z.object({ count: z.number().positive().default(7) }) }),
createLogic: () => createMachine({ id: 'custom' }) });
export default { machines: { custom }, machineConfigs: { custom: PATCH } };`;
    await writeFile(file, source.replace('PATCH', '{}'));
    const store = new ConfigDocumentStore();
    const result = await store.resolveCurrent(ctx, parseCliArgs(['config', 'inspect']), 'custom');
    expect(result.value).toEqual({ count: 7 });
    expect(result.provenance['count']).toMatchObject({ level: 'schema-default' });
    await writeFile(file, source.replace('PATCH', '{ count: -1 }'));
    expect(await store.validateAll(ctx)).toEqual([
      expect.objectContaining({ path: 'count', code: 'too_small', file, scope: 'project' }),
    ]);
  });
});
