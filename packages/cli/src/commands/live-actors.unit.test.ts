import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthFileStorage } from '@zf/ai';
import { ScopePaths } from '@zf/config';
import { createAllTools, ToolRegistry } from '@zf/tools';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { CliPresenter } from '../output/presenter.ts';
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
    const root = await mkdtemp(join(tmpdir(), 'zf-live-actors-'));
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

    const tools = new ToolRegistry();
    tools.registerMany(createAllTools(cwd), 'builtin');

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
});
