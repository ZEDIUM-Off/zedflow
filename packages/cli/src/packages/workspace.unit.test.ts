import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pnpmWorkspaceFile, ScopePaths, scopePackageJsonFile } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import type { PnpmRunner } from '../commands/context.ts';
import { ensureScopeWorkspace, installScopeDependencies } from './workspace.ts';

const dirs: string[] = [];

const makePaths = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-pkg-ws-'));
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

describe('scope pnpm workspace', () => {
  test('creates pnpm-workspace.yaml and private package.json once per scope without clobbering existing files', async () => {
    const paths = await makePaths();
    const scopeRoot = await ensureScopeWorkspace(paths, 'project');

    expect(scopeRoot).toBe(paths.projectDir);
    const yaml = await readFile(pnpmWorkspaceFile(paths, 'project'), 'utf8');
    expect(yaml).toContain("'machines/**'");
    expect(yaml).toContain("'tools/**'");
    expect(yaml).toContain("'actors/**'");
    expect(yaml).toContain("'!**/node_modules/**'");
    expect(yaml).toContain("'!**/.git/**'");

    const pkg = JSON.parse(await readFile(scopePackageJsonFile(paths, 'project'), 'utf8')) as {
      name: string;
      private: boolean;
    };
    expect(pkg).toEqual({ name: 'zedflow-scope', private: true });

    await writeFile(pnpmWorkspaceFile(paths, 'project'), "packages:\n  - 'custom/**'\n", 'utf8');
    await ensureScopeWorkspace(paths, 'project');
    expect(await readFile(pnpmWorkspaceFile(paths, 'project'), 'utf8')).toBe(
      "packages:\n  - 'custom/**'\n",
    );
  });

  test('installs git package dependencies at scope root unless repo ships its own pnpm-workspace.yaml', async () => {
    const paths = await makePaths();
    const calls: { args: readonly string[]; cwd: string }[] = [];
    const pnpm: PnpmRunner = {
      run: async (args, cwd) => {
        calls.push({ args, cwd });
        return { exitCode: 0, stdout: 'ok', stderr: '' };
      },
    };

    const standardPkg = join(paths.gitPackagesDir('project', 'machines'), 'github.com/acme/flow');
    await mkdir(standardPkg, { recursive: true });
    await writeFile(join(standardPkg, 'package.json'), JSON.stringify({ name: 'flow' }), 'utf8');
    await installScopeDependencies(pnpm, paths, 'project', standardPkg);
    expect(calls).toEqual([{ args: ['install'], cwd: paths.projectDir }]);

    const monorepoPkg = join(paths.gitPackagesDir('project', 'tools'), 'github.com/acme/mono');
    await mkdir(monorepoPkg, { recursive: true });
    await writeFile(join(monorepoPkg, 'package.json'), JSON.stringify({ name: 'mono' }), 'utf8');
    await writeFile(join(monorepoPkg, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
    await installScopeDependencies(pnpm, paths, 'project', monorepoPkg);
    expect(calls[1]).toEqual({ args: ['install'], cwd: monorepoPkg });

    const noPkgJson = join(paths.gitPackagesDir('project', 'actors'), 'github.com/acme/raw');
    await mkdir(noPkgJson, { recursive: true });
    await installScopeDependencies(pnpm, paths, 'project', noPkgJson);
    expect(calls).toHaveLength(2);
  });
});
