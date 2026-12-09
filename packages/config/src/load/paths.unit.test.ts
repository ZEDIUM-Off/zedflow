import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { ScopePaths } from './paths.ts';

describe('ScopePaths', () => {
  test('resolves global and project directories, config files, cache, auth, models, and runs dirs', () => {
    const paths = new ScopePaths({ cwd: '/tmp/proj', globalDir: '/tmp/home/.zedflow' });
    expect(paths.cwd).toBe(resolve('/tmp/proj'));
    expect(paths.globalDir).toBe(resolve('/tmp/home/.zedflow'));
    expect(paths.projectDir).toBe(join(resolve('/tmp/proj'), '.zedflow'));
    expect(paths.rootDir('global')).toBe(paths.globalDir);
    expect(paths.rootDir('project')).toBe(paths.projectDir);
    expect(paths.configFile('global')).toBe(join(paths.globalDir, 'zedflow.config.ts'));
    expect(paths.configFile('project')).toBe(join(paths.cwd, 'zedflow.config.ts'));
    expect(paths.cacheDir('global')).toBe(join(paths.globalDir, 'cache'));
    expect(paths.cacheDir('project')).toBe(join(paths.projectDir, 'cache'));
    expect(paths.authFile('global')).toBe(join(paths.globalDir, 'auth.json'));
    expect(paths.modelsFile('project')).toBe(join(paths.projectDir, 'models.json'));
    expect(paths.runsDir('project')).toBe(join(paths.projectDir, 'runs'));
  });
});
