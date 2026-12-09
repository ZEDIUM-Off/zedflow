import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AuthFileStorage } from '@zf/ai';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { TsModuleLoader } from '../loader/ts-loader.ts';
import { CliPresenter } from '../output/presenter.ts';
import { AuthStatusInspector, formatAuthStatusHuman, readAuthBindings } from './auth-status.ts';

const dirs: string[] = [];

const makePaths = async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-auth-status-'));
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

describe('AuthStatusInspector', () => {
  test('passes the project cache directory while loading scoped configs', async () => {
    const ctx = { paths: await makePaths(), presenter: new CliPresenter(), env: {} };
    const load = vi
      .spyOn(TsModuleLoader.prototype, 'loadZedflowConfig')
      .mockResolvedValue(undefined);
    try {
      await new AuthStatusInspector().inspect(ctx, { machineId: 'reviewer' });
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

  test('extracts defaultProfile and providerProfiles from config records', () => {
    expect(readAuthBindings({})).toEqual({});
    expect(
      readAuthBindings({
        authProfile: 'work',
        auth: { openai: 'corp', invalid: 42 },
      }),
    ).toEqual({
      defaultProfile: 'work',
      providerProfiles: { openai: 'corp' },
    });
  });

  test('lists all entries and resolves effective machine auth from settings bindings', async () => {
    const paths = await makePaths();
    const globalAuth = new AuthFileStorage(paths.authFile('global'));
    await globalAuth.set('openai', { type: 'api_key', key: 'sk-base' });
    await globalAuth.set('openai@work', { type: 'api_key', key: 'sk-work' });
    await globalAuth.set('anthropic#reviewer', { type: 'api_key', key: 'sk-reviewer' });

    await mkdir(join(paths.cwd, '.zedflow'), { recursive: true });
    await writeFile(
      paths.configFile('project'),
      'export default ' +
        JSON.stringify({
          machineConfigs: {
            reviewer: {
              authProfile: 'work',
            },
          },
        }),
      'utf8',
    );

    const report = await new AuthStatusInspector().inspect(
      { paths, presenter: new CliPresenter(), env: {} },
      { machineId: 'reviewer' },
    );

    expect(report.machineId).toBe('reviewer');
    expect(report.providers.map((entry) => entry.key)).toEqual([
      'anthropic#reviewer',
      'openai',
      'openai@work',
    ]);
    expect(report.effective).toEqual([
      expect.objectContaining({
        provider: 'anthropic',
        key: 'anthropic#reviewer',
        machineId: 'reviewer',
        scope: 'global',
      }),
      expect.objectContaining({
        provider: 'openai',
        key: 'openai@work',
        profile: 'work',
        scope: 'global',
      }),
    ]);

    const human = formatAuthStatusHuman(report);
    expect(human).toContain('openai@work');
    expect(human).toContain('Effective (reviewer):');
  });
});
