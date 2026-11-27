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

const writeMachine = async (dir: string, id: string, version: string, description: string) => {
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'machine.zf.json'),
    JSON.stringify({ id, version, entry: './src/index.ts', description }),
    'utf8',
  );
};

const seedLayeredCatalog = async (paths: ScopePaths) => {
  const globalPkg = join(paths.npmPackagesDir('global'), 'node_modules', '@acme', 'global-pack');
  const projectPkg = join(paths.cwd, 'local-pkg');
  const fixtures: readonly (readonly [string, string, string, string])[] = [
    [globalPkg, 'layered', '1.0.0', 'Global pkg'],
    [join(globalPkg, 'machines', 'pkg-only'), 'pkg-only', '1.0.0', 'Global pkg only'],
    [join(globalPkg, 'machines', 'global-win'), 'global-win', '1.0.0', 'Global pkg loses'],
    [join(paths.machinesDir('global'), 'layered'), 'layered', '2.0.0', 'Global local'],
    [join(paths.machinesDir('global'), 'global-win'), 'global-win', '2.0.0', 'Global local wins'],
    [projectPkg, 'layered', '3.0.0', 'Project pkg'],
    [join(projectPkg, 'machines', 'proj-pkg-only'), 'proj-pkg-only', '3.0.0', 'Project pkg wins'],
    [join(paths.machinesDir('project'), 'layered'), 'layered', '4.0.0', 'Project local'],
  ];
  for (const [dir, id, version, desc] of fixtures) {
    await writeMachine(dir, id, version, desc);
  }
  await mkdir(paths.projectDir, { recursive: true });
  await writeFile(
    paths.settingsFile('global'),
    JSON.stringify({ packages: ['npm:@acme/global-pack'] }),
    'utf8',
  );
  await writeFile(
    paths.settingsFile('project'),
    JSON.stringify({ packages: ['./local-pkg'] }),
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

describe('MachineCatalog', () => {
  test('enforces 5-tier precedence: project local > project pkg > global local > global pkg > builtin', async () => {
    const paths = await makeWorkspace();
    await seedLayeredCatalog(paths);

    const catalog = new MachineCatalog(paths);
    const list = await catalog.list();
    expect(list.filter((item) => item.scope === 'builtin').map((item) => item.id)).toEqual([
      'agent',
    ]);
    expect(await catalog.get('pkg-only')).toMatchObject({
      scope: 'global',
      version: '1.0.0',
      packageSource: 'npm:@acme/global-pack',
    });
    expect(await catalog.get('global-win')).toMatchObject({
      scope: 'global',
      version: '2.0.0',
      description: 'Global local wins',
    });
    expect((await catalog.get('global-win'))?.packageSource).toBeUndefined();
    expect(await catalog.get('proj-pkg-only')).toMatchObject({
      scope: 'project',
      version: '3.0.0',
      packageSource: './local-pkg',
    });
    expect(await catalog.get('layered')).toMatchObject({
      scope: 'project',
      version: '4.0.0',
      description: 'Project local',
    });
  });
});
