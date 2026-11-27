import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { ScopePaths } from './paths.ts';

describe('ScopePaths', () => {
  test('resolves global and project directories and standard files', () => {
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
    expect(paths.runsDir('project')).toBe(join(paths.projectDir, 'runs'));
    expect(paths.npmPackagesDir('global')).toBe(join(paths.globalDir, 'npm'));
    expect(paths.npmPackagesDir('project')).toBe(join(paths.projectDir, 'npm'));
    expect(paths.gitPackagesDir('global')).toBe(join(paths.globalDir, 'git'));
    expect(paths.gitPackagesDir('project')).toBe(join(paths.projectDir, 'git'));
  });
});
