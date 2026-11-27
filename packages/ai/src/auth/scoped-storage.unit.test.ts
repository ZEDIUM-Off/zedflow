import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { AuthFileStorage } from './auth-storage.ts';
import { parseAuthKey } from './credential-key.ts';
import { ScopedAuthStorage } from './scoped-storage.ts';
import { AuthValueResolver } from './value-resolver.ts';

const tempDirs: string[] = [];

const makePaths = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-ai-scoped-storage-'));
  tempDirs.push(root);
  return new ScopePaths({ cwd: join(root, 'repo'), globalDir: join(root, 'global') });
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('ScopedAuthStorage', () => {
  test('resolves project over global and attaches key, profile, and machineId metadata', async () => {
    const paths = await makePaths();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    const projectStorage = new AuthFileStorage(paths.authFile('project'));
    await globalStorage.set('openai@work', { type: 'api_key', key: 'sk-global' });
    await projectStorage.set('openai@work', { type: 'api_key', key: 'sk-project' });
    await globalStorage.set('anthropic#review', { type: 'api_key', key: 'sk-machine' });

    const layers = new ScopedAuthStorage({ paths, resolver: new AuthValueResolver() });
    await expect(layers.resolveKey(parseAuthKey('openai@work'), undefined)).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-project' },
      scope: 'project',
      source: paths.authFile('project'),
      key: 'openai@work',
      profile: 'work',
    });
    await expect(layers.resolveKey(parseAuthKey('anthropic#review'), undefined)).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-machine' },
      scope: 'global',
      source: paths.authFile('global'),
      key: 'anthropic#review',
      machineId: 'review',
    });
  });

  test('lists merged entries with project overriding global, and supports modify/delete', async () => {
    const paths = await makePaths();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    await globalStorage.set('openai', { type: 'api_key', key: 'sk-global' });

    const layers = new ScopedAuthStorage({
      paths,
      resolver: new AuthValueResolver(),
      defaultWriteScope: 'project',
    });
    await layers.modify('openai', async () => ({
      type: 'oauth',
      access: 'acc',
      refresh: 'ref',
      expires: 1_000,
    }));

    await expect(layers.listEntries()).resolves.toEqual([
      {
        key: 'openai',
        providerId: 'openai',
        type: 'oauth',
        scope: 'project',
        source: paths.authFile('project'),
      },
    ]);

    await layers.delete('openai');
    await expect(layers.listEntries()).resolves.toEqual([]);
  });
});
