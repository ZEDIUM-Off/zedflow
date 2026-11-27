import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { MachineCatalog } from './catalog.ts';

const dirs: string[] = [];

const makeWorkspace = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-catalog-'));
  dirs.push(root);
  const cwd = join(root, 'project');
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

describe('MachineCatalog', () => {
  test('discovers builtins, global, and project machines with project > global > builtin precedence', async () => {
    const paths = await makeWorkspace();
    const globalFlow = join(paths.machinesDir('global'), 'demo-flow');
    const projectFlow = join(paths.machinesDir('project'), 'demo-flow');
    const globalOnly = join(paths.machinesDir('global'), 'global-flow');
    await mkdir(globalFlow, { recursive: true });
    await mkdir(projectFlow, { recursive: true });
    await mkdir(globalOnly, { recursive: true });

    await writeFile(
      join(globalFlow, 'machine.zf.json'),
      JSON.stringify({
        id: 'demo-flow',
        version: '1.0.0',
        entry: './src/index.ts',
        description: 'Global',
      }),
      'utf8',
    );
    await writeFile(
      join(projectFlow, 'machine.zf.json'),
      JSON.stringify({
        id: 'demo-flow',
        version: '2.0.0',
        entry: './src/index.ts',
        description: 'Project',
      }),
      'utf8',
    );
    await writeFile(
      join(globalOnly, 'machine.zf.json'),
      JSON.stringify({ id: 'global-flow', version: '0.2.0', entry: './src/index.ts' }),
      'utf8',
    );

    const catalog = new MachineCatalog(paths);
    const list = await catalog.list();
    expect(list.filter((item) => item.scope === 'builtin').map((item) => item.id)).toEqual([
      'agent',
    ]);
    expect(await catalog.get('global-flow')).toMatchObject({ scope: 'global', version: '0.2.0' });
    expect(await catalog.get('demo-flow')).toMatchObject({
      scope: 'project',
      version: '2.0.0',
      description: 'Project',
    });
  });
});
