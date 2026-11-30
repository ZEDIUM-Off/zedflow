import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import type { GitRunner, PnpmRunner } from '../commands/context.ts';
import { PackageManager } from './manager.ts';

const dirs: string[] = [];

const extractNpmName = (spec: string): string => {
  const splitAt = spec.startsWith('@')
    ? spec.indexOf('@', spec.indexOf('/') + 1)
    : spec.indexOf('@');
  return splitAt === -1 ? spec : spec.slice(0, splitAt);
};

const createFakePnpm = (calls: { args: readonly string[]; cwd: string }[]): PnpmRunner => ({
  run: async (args, dir) => {
    calls.push({ args, cwd: dir });
    if (args[0] === 'add' && args[1] !== undefined) {
      const pkgDir = join(dir, 'node_modules', ...extractNpmName(args[1]).split('/'));
      await mkdir(pkgDir, { recursive: true });
      await writeFile(
        join(pkgDir, 'machine.zf.json'),
        JSON.stringify({ id: 'pkg-flow', version: '1.0.0', entry: './index.ts' }),
        'utf8',
      );
    }
    return { exitCode: 0, stdout: 'ok', stderr: '' };
  },
});

const createFakeGit = (calls: { args: readonly string[]; cwd: string }[]): GitRunner => ({
  run: async (args, dir) => {
    calls.push({ args, cwd: dir });
    if (args[0] === 'clone' && args[2] !== undefined) {
      await mkdir(join(args[2], 'tools'), { recursive: true });
      await writeFile(
        join(args[2], 'tools', 'git-tool.zf.json'),
        JSON.stringify({ name: 'gitTool', description: 'Tool from git' }),
        'utf8',
      );
    }
    return { exitCode: 0, stdout: 'ok', stderr: '' };
  },
});

const makeHarness = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-pkg-mgr-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const pnpmCalls: { args: readonly string[]; cwd: string }[] = [];
  const gitCalls: { args: readonly string[]; cwd: string }[] = [];
  const manager = new PackageManager({
    paths,
    pnpmRunner: createFakePnpm(pnpmCalls),
    gitRunner: createFakeGit(gitCalls),
  });
  return { paths, pnpmCalls, gitCalls, manager };
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('PackageManager', () => {
  test('installs, lists, and resolves roots for npm, git, and local packages', async () => {
    const { paths, manager } = await makeHarness();
    const localDir = join(paths.cwd, 'local-pack');
    await mkdir(localDir, { recursive: true });
    await writeFile(
      join(localDir, 'machine.zf.json'),
      JSON.stringify({ id: 'local-flow', version: '0.1.0', entry: './index.ts' }),
      'utf8',
    );

    const npmInfo = await manager.install('npm:@acme/flow', 'project');
    expect(npmInfo).toMatchObject({
      type: 'npm',
      category: 'machines',
      name: '@acme/flow',
      scope: 'project',
      installed: true,
      pinned: false,
      machinesCount: 1,
      toolsCount: 0,
      actorsCount: 0,
    });

    const gitInfo = await manager.install('github.com/acme/tools-pack@v1.0.0', 'global', 'tools');
    expect(gitInfo).toMatchObject({
      type: 'git',
      category: 'tools',
      host: 'github.com',
      maintainer: 'acme',
      repo: 'tools-pack',
      ref: 'v1.0.0',
      pinned: true,
      scope: 'global',
      toolsCount: 1,
      actorsCount: 0,
    });

    const localInfo = await manager.install('./local-pack', 'project');
    expect(localInfo).toMatchObject({
      type: 'local',
      category: 'machines',
      installed: true,
      machinesCount: 1,
    });
    expect(await manager.list(['project', 'global'])).toHaveLength(3);
    expect(await manager.list(['project', 'global'], 'tools')).toHaveLength(1);
    expect(await manager.resolvePackageRoots('project')).toHaveLength(2);
    expect(await manager.resolvePackageRoots('global')).toHaveLength(1);

    const settings = JSON.parse(await readFile(paths.settingsFile('project'), 'utf8')) as {
      packages: { machines?: string[] };
    };
    expect(settings.packages).toEqual({ machines: ['npm:@acme/flow', './local-pack'] });
  });

  test('updates npm/git packages, skips local, and removes without deleting local dirs', async () => {
    const { paths, pnpmCalls, gitCalls, manager } = await makeHarness();
    const localDir = join(paths.cwd, 'local-pack');
    await mkdir(localDir, { recursive: true });

    await manager.install('npm:@acme/flow', 'project');
    await manager.install('./local-pack', 'project');
    await manager.install('github.com/acme/tools-pack@v1.0.0', 'global');

    const updatedProject = await manager.update('project');
    expect(updatedProject.map((item) => item.status)).toEqual(['updated', 'skipped']);
    expect(
      pnpmCalls.some((call) => call.args[0] === 'update' && call.args[1] === '@acme/flow'),
    ).toBe(true);

    const updatedGit = await manager.update('global', 'git:github.com/acme/tools-pack');
    expect(updatedGit).toHaveLength(1);
    expect(gitCalls.some((call) => call.args[0] === 'fetch')).toBe(true);

    expect((await manager.remove('@acme/flow', 'project')).removed).toBe(true);
    expect((await manager.remove('./local-pack', 'project')).removed).toBe(true);
    await expect(access(localDir)).resolves.toBeUndefined();
    expect((await manager.remove('nonexistent', 'project')).removed).toBe(false);
  });
});
