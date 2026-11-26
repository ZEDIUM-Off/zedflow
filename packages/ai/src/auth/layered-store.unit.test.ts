import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { AuthFileStorage } from './auth-storage.ts';
import { LayeredCredentialStore } from './layered-store.ts';
import { AuthValueResolver } from './value-resolver.ts';

const tempDirs: string[] = [];

const makePaths = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-ai-layered-store-'));
  tempDirs.push(root);
  return new ScopePaths({ cwd: join(root, 'repo'), globalDir: join(root, 'global') });
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('LayeredCredentialStore', () => {
  test('resolves credentials in strict env > project > global precedence with provenance', async () => {
    const paths = await makePaths();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    const projectStorage = new AuthFileStorage(paths.authFile('project'));

    await globalStorage.set('openai', { type: 'api_key', key: 'sk-global' });
    await globalStorage.set('anthropic', { type: 'api_key', key: 'sk-ant-global' });
    await globalStorage.set('google', { type: 'api_key', key: 'sk-google-global' });
    await projectStorage.set('openai', { type: 'api_key', key: 'sk-project' });
    await projectStorage.set('anthropic', { type: 'api_key', key: 'sk-ant-project' });

    const store = new LayeredCredentialStore({
      paths,
      env: { OPENAI_API_KEY: 'sk-env' },
    });

    await expect(store.resolveWithProvenance('openai')).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-env' },
      scope: 'env',
      source: 'OPENAI_API_KEY',
    });
    await expect(store.resolveWithProvenance('anthropic')).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-ant-project' },
      scope: 'project',
      source: paths.authFile('project'),
    });
    await expect(store.resolveWithProvenance('google')).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-google-global' },
      scope: 'global',
      source: paths.authFile('global'),
    });
    await expect(store.resolveWithProvenance('missing')).resolves.toBeUndefined();
  });

  test('resolves $ENV_VAR and opt-in !command entries without running commands during list()', async () => {
    const paths = await makePaths();
    const projectStorage = new AuthFileStorage(paths.authFile('project'));
    await projectStorage.set('openai', { type: 'api_key', key: '$MY_CUSTOM_OPENAI' });
    await projectStorage.set('anthropic', { type: 'api_key', key: '!vault read anthropic' });

    let commandCalls = 0;
    const resolver = new AuthValueResolver({
      env: { MY_CUSTOM_OPENAI: 'sk-indirect-env' },
      commandRunner: async () => {
        commandCalls += 1;
        return 'sk-from-vault';
      },
    });
    const store = new LayeredCredentialStore({ paths, resolver });

    const listed = await store.list();
    expect(commandCalls).toBe(0);
    expect(listed).toEqual([
      { providerId: 'anthropic', type: 'api_key' },
      { providerId: 'openai', type: 'api_key' },
    ]);

    await expect(store.read('openai')).resolves.toEqual({
      type: 'api_key',
      key: 'sk-indirect-env',
    });
    await expect(store.read('anthropic')).resolves.toEqual({
      type: 'api_key',
      key: 'sk-from-vault',
    });
    expect(commandCalls).toBe(1);
  });

  test('adapts into Pi CredentialStore with modify and delete support', async () => {
    const paths = await makePaths();
    const store = new LayeredCredentialStore({ paths, defaultWriteScope: 'project' });
    const piStore = store.toPiCredentialStore();

    await piStore.modify('openai', async () => ({
      type: 'oauth',
      access: 'acc-1',
      refresh: 'ref-1',
      expires: 2_000_000_000,
    }));
    await expect(piStore.read('openai')).resolves.toMatchObject({
      type: 'oauth',
      access: 'acc-1',
    });

    await piStore.delete('openai');
    await expect(piStore.read('openai')).resolves.toBeUndefined();
  });
});
