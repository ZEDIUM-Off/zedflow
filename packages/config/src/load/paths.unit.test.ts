import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { categoryDir, pnpmWorkspaceFile, scopePackageJsonFile, ScopePaths } from './paths.ts';

describe('ScopePaths', () => {
  test('resolves global and project directories, category package dirs, and workspace files', () => {
    const paths = new ScopePaths({ cwd: '/tmp/proj', globalDir: '/tmp/home/.zedflow' });
    expect(paths.cwd).toBe(resolve('/tmp/proj'));
    expect(paths.globalDir).toBe(resolve('/tmp/home/.zedflow'));
    expect(paths.projectDir).toBe(join(resolve('/tmp/proj'), '.zedflow'));
    expect(paths.settingsFile('global')).toBe(join(paths.globalDir, 'settings.zf.json'));
    expect(paths.settingsFile('project')).toBe(join(paths.projectDir, 'settings.zf.json'));
    expect(paths.authFile('global')).toBe(join(paths.globalDir, 'auth.json'));
    expect(paths.modelsFile('project')).toBe(join(paths.projectDir, 'models.json'));
    expect(paths.machinesDir('project')).toBe(join(paths.projectDir, 'machines'));
    expect(paths.toolsDir('global')).toBe(join(paths.globalDir, 'tools'));
    expect(paths.actorsDir('project')).toBe(join(paths.projectDir, 'actors'));
    expect(paths.runsDir('project')).toBe(join(paths.projectDir, 'runs'));
    expect(paths.npmPackagesDir('global')).toBe(join(paths.globalDir, 'machines', 'npm'));
    expect(paths.npmPackagesDir('project', 'tools')).toBe(join(paths.projectDir, 'tools', 'npm'));
    expect(paths.gitPackagesDir('global', 'actors')).toBe(join(paths.globalDir, 'actors', 'git'));
    expect(paths.gitPackagesDir('project')).toBe(join(paths.projectDir, 'machines', 'git'));
    expect(categoryDir(paths, 'project', 'actors')).toBe(join(paths.projectDir, 'actors'));
    expect(pnpmWorkspaceFile(paths, 'project')).toBe(join(paths.projectDir, 'pnpm-workspace.yaml'));
    expect(scopePackageJsonFile(paths, 'global')).toBe(join(paths.globalDir, 'package.json'));
  });
});
