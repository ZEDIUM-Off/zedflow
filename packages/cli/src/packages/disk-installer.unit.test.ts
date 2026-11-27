import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import type { GitRunner, PnpmRunner } from '../commands/context.ts';
import { PackageDiskInstaller } from './disk-installer.ts';
import { parsePackageSource } from './source-parser.ts';

const dirs: string[] = [];

const makeHarness = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-pkg-disk-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const pnpmCalls: { args: readonly string[]; cwd: string }[] = [];
  const gitCalls: { args: readonly string[]; cwd: string }[] = [];

  const pnpmRunner: PnpmRunner = {
    run: async (args, dir) => {
      pnpmCalls.push({ args, cwd: dir });
      return { exitCode: 0, stdout: 'ok', stderr: '' };
    },
  };
  const gitRunner: GitRunner = {
    run: async (args, dir) => {
      gitCalls.push({ args, cwd: dir });
      if (args[0] === 'clone' && args[2] !== undefined) {
        await mkdir(args[2], { recursive: true });
        await writeFile(join(args[2], 'package.json'), JSON.stringify({ name: 'cloned' }), 'utf8');
      }
      return { exitCode: 0, stdout: 'ok', stderr: '' };
    },
  };

  return {
    paths,
    pnpmCalls,
    gitCalls,
    installer: new PackageDiskInstaller({ paths, pnpmRunner, gitRunner }),
  };
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('PackageDiskInstaller', () => {
  test('isolates npm packages inside .zedflow/npm without touching host package.json', async () => {
    const { paths, pnpmCalls, installer } = await makeHarness();
    const parsed = parsePackageSource('npm:@acme/flow@1.2.0');

    const installedPath = await installer.install(parsed, 'project');
    expect(installedPath).toBe(
      join(paths.npmPackagesDir('project'), 'node_modules', '@acme', 'flow'),
    );
    const bootstrap = JSON.parse(
      await readFile(join(paths.npmPackagesDir('project'), 'package.json'), 'utf8'),
    ) as { name: string; private: boolean };
    expect(bootstrap).toEqual({ name: 'zedflow-packages', private: true });
    await expect(access(join(paths.cwd, 'package.json'))).rejects.toThrow();

    await installer.update(parsed, 'project');
    await installer.remove(parsed, 'project');

    expect(pnpmCalls).toEqual([
      { args: ['add', '@acme/flow@1.2.0'], cwd: paths.npmPackagesDir('project') },
      { args: ['add', '@acme/flow@1.2.0'], cwd: paths.npmPackagesDir('project') },
      { args: ['remove', '@acme/flow'], cwd: paths.npmPackagesDir('project') },
    ]);
  });

  test('clones, checks out ref, runs pnpm install, updates, and removes git packages', async () => {
    const { paths, pnpmCalls, gitCalls, installer } = await makeHarness();
    const parsed = parsePackageSource('git:github.com/acme/flow@v1.0.0');

    const targetDir = await installer.install(parsed, 'global');
    expect(targetDir).toBe(join(paths.gitPackagesDir('global'), 'github.com', 'acme', 'flow'));
    expect(gitCalls).toEqual([
      {
        args: ['clone', 'https://github.com/acme/flow', targetDir],
        cwd: join(paths.gitPackagesDir('global'), 'github.com', 'acme'),
      },
      { args: ['checkout', 'v1.0.0'], cwd: targetDir },
    ]);
    expect(pnpmCalls).toEqual([{ args: ['install'], cwd: targetDir }]);

    expect(await installer.update(parsed, 'global')).toBe('updated');
    expect(gitCalls.slice(2)).toEqual([
      { args: ['fetch', '--tags', 'origin'], cwd: targetDir },
      { args: ['checkout', 'v1.0.0'], cwd: targetDir },
    ]);

    await installer.remove(parsed, 'global');
    await expect(access(targetDir)).rejects.toThrow();
  });

  test('validates local directories and never deletes them on remove or update', async () => {
    const { paths, installer } = await makeHarness();
    const localPkg = join(paths.cwd, 'local-pack');
    await mkdir(localPkg, { recursive: true });
    const parsed = parsePackageSource('./local-pack');

    expect(await installer.install(parsed, 'project')).toBe(localPkg);
    expect(await installer.update(parsed, 'project')).toBe('skipped');
    await installer.remove(parsed, 'project');
    await expect(access(localPkg)).resolves.toBeUndefined();

    await expect(
      installer.install(parsePackageSource('./missing-pack'), 'project'),
    ).rejects.toThrow(/does not exist/);
  });
});
