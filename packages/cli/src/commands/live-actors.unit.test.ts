import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AuthFileStorage } from '@zf/ai';
import { ScopePaths } from '@zf/config';
import { createAllTools } from '@zf/tools';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { CliPresenter } from '../output/presenter.ts';
import { createHostAuthContext } from './host-auth-context.ts';
import { LiveActorFactory } from './live-actors.ts';

const dirs: string[] = [];

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('LiveActorFactory', () => {
  test('wires modelCall, classifyCall, imageCall, and toolCall actors with machine auth context', async () => {
    const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-live-actors-'));
    dirs.push(root);
    const cwd = join(root, 'proj');
    const globalDir = join(root, 'global');
    await mkdir(cwd, { recursive: true });
    await mkdir(globalDir, { recursive: true });
    const paths = new ScopePaths({ cwd, globalDir });

    await new AuthFileStorage(paths.authFile('global')).set('openai@work', {
      type: 'api_key',
      key: 'sk-work-live',
    });

    const tools = createAllTools(cwd);

    const actors = await new LiveActorFactory().build(
      { paths, presenter: new CliPresenter(), env: {} },
      'agent',
      { authProfile: 'work', auth: { openai: 'work' } },
      tools,
    );

    expect(actors.modelCall).toBeDefined();
    expect(actors.classifyCall).toBeDefined();
    expect(actors.imageCall).toBeDefined();
    expect(actors.toolCall).toBeDefined();
  });

  test('isolates host AuthContext env and home directory from ambient process state', async () => {
    const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-auth-ctx-'));
    dirs.push(root);
    const adc = join(root, 'adc.json');
    await writeFile(adc, '{}');

    const isolated = createHostAuthContext({ OPENAI_API_KEY: 'sk-only', EMPTY: '   ' });
    expect(await isolated.env('OPENAI_API_KEY')).toBe('sk-only');
    expect(await isolated.env('EMPTY')).toBeUndefined();
    expect(await isolated.env('PATH')).toBeUndefined();
    expect(await isolated.fileExists(adc)).toBe(true);
    expect(await isolated.fileExists('~/adc.json')).toBe(false);

    const withHome = createHostAuthContext({ HOME: root });
    expect(await withHome.fileExists('~/adc.json')).toBe(true);
    expect(await withHome.fileExists('~/missing.json')).toBe(false);
    expect(await withHome.fileExists('~other/adc.json')).toBe(false);

    const withProfile = createHostAuthContext({ USERPROFILE: root });
    expect(await withProfile.fileExists('~/adc.json')).toBe(true);
  });
});
