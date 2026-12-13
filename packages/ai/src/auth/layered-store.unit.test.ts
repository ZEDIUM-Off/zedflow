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
      key: 'openai',
    });
    await expect(store.resolveWithProvenance('anthropic')).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-ant-project' },
      scope: 'project',
      source: paths.authFile('project'),
      key: 'anthropic',
    });
    await expect(store.resolveWithProvenance('google')).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-google-global' },
      scope: 'global',
      source: paths.authFile('global'),
      key: 'google',
    });
    await expect(store.resolveWithProvenance('missing')).resolves.toBeUndefined();
  });

  test('prefers profile > machine > env > project > global and supports explicit composite keys', async () => {
    const paths = await makePaths();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    const projectStorage = new AuthFileStorage(paths.authFile('project'));

    await globalStorage.set('openai', { type: 'api_key', key: 'sk-base-global' });
    await globalStorage.set('openai@work', { type: 'api_key', key: 'sk-work-global' });
    await projectStorage.set('openai@work', { type: 'api_key', key: 'sk-work-project' });
    await projectStorage.set('openai#review', { type: 'api_key', key: 'sk-review-project' });
    await globalStorage.set('anthropic#review', { type: 'api_key', key: 'sk-ant-review-global' });
    await globalStorage.set('google', { type: 'api_key', key: 'sk-google-global' });

    const store = new LayeredCredentialStore({
      paths,
      env: { OPENAI_API_KEY: 'sk-env-openai', ANTHROPIC_API_KEY: 'sk-env-ant' },
      machineId: 'review',
      defaultProfile: 'default',
      providerProfiles: { openai: 'work' },
    });

    await expect(store.resolveWithProvenance('openai')).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-work-project' },
      scope: 'project',
      source: paths.authFile('project'),
      key: 'openai@work',
      profile: 'work',
    });
    await expect(store.resolveWithProvenance('anthropic')).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-ant-review-global' },
      scope: 'global',
      source: paths.authFile('global'),
      key: 'anthropic#review',
      machineId: 'review',
    });
    await expect(store.resolveWithProvenance('google')).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-google-global' },
      scope: 'global',
      source: paths.authFile('global'),
      key: 'google',
    });
    await expect(store.resolveWithProvenance('openai#review')).resolves.toEqual({
      credential: { type: 'api_key', key: 'sk-review-project' },
      scope: 'project',
      source: paths.authFile('project'),
      key: 'openai#review',
      machineId: 'review',
    });
    await expect(store.resolveWithProvenance('openai@missing')).resolves.toBeUndefined();
  });

  test('list() discovers machine and profile providers matching context and excludes unrelated ones', async () => {
    const paths = await makePaths();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    const projectStorage = new AuthFileStorage(paths.authFile('project'));

    await globalStorage.set('openai@work', {
      type: 'oauth',
      access: 'acc-work',
      refresh: 'ref-work',
      expires: 2_000_000_000,
    });
    await projectStorage.set('anthropic#review', { type: 'api_key', key: 'sk-review' });
    await globalStorage.set('google@personal', { type: 'api_key', key: 'sk-personal' });
    await globalStorage.set('xai#other', { type: 'api_key', key: 'sk-other' });

    const store = new LayeredCredentialStore({
      paths,
      env: { OPENAI_API_KEY: 'sk-env' },
      machineId: 'review',
      defaultProfile: 'work',
    });

    await expect(store.list()).resolves.toEqual([
      { providerId: 'anthropic', type: 'api_key' },
      { providerId: 'openai', type: 'oauth' },
    ]);
  });

  test('listEntries() returns all stored and env keys with scope, source, and parsed metadata', async () => {
    const paths = await makePaths();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    const projectStorage = new AuthFileStorage(paths.authFile('project'));

    await globalStorage.set('openai', { type: 'api_key', key: 'sk-global' });
    await globalStorage.set('openai@work', { type: 'api_key', key: 'sk-work-global' });
    await projectStorage.set('openai@work', {
      type: 'oauth',
      access: 'acc-1',
      refresh: 'ref-1',
      expires: 2_000_000_000,
    });
    await projectStorage.set('anthropic#review', { type: 'api_key', key: 'sk-ant-review' });

    const store = new LayeredCredentialStore({
      paths,
      env: { OPENAI_API_KEY: 'sk-env' },
    });

    await expect(store.listEntries()).resolves.toEqual([
      {
        key: 'anthropic#review',
        providerId: 'anthropic',
        machineId: 'review',
        type: 'api_key',
        scope: 'project',
        source: paths.authFile('project'),
      },
      {
        key: 'openai',
        providerId: 'openai',
        type: 'api_key',
        scope: 'env',
        source: 'OPENAI_API_KEY',
      },
      {
        key: 'openai@work',
        providerId: 'openai',
        profile: 'work',
        type: 'oauth',
        scope: 'project',
        source: paths.authFile('project'),
      },
    ]);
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

  test('modify updates active profile entry in its owning layer without cross-contamination', async () => {
    const paths = await makePaths();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    const projectStorage = new AuthFileStorage(paths.authFile('project'));
    const oauth = (access: string, refresh: string, expires = 2_000_000_000_000) => ({
      type: 'oauth' as const,
      access,
      refresh,
      expires,
    });

    await globalStorage.set('openai', oauth('base-access', 'base-refresh'));
    await globalStorage.set('openai@work', oauth('work-stale', 'work-old-refresh', 1));
    const store = new LayeredCredentialStore({
      paths,
      defaultProfile: 'work',
      defaultWriteScope: 'project',
    });

    await store.modify('openai', async (current) => {
      expect(current).toMatchObject({ type: 'oauth', access: 'work-stale' });
      return oauth('work-fresh', 'work-new-refresh', 3_000_000_000_000);
    });

    await expect(globalStorage.get('openai@work')).resolves.toMatchObject({
      access: 'work-fresh',
      refresh: 'work-new-refresh',
    });
    await expect(globalStorage.get('openai')).resolves.toMatchObject({
      access: 'base-access',
      refresh: 'base-refresh',
    });
    await expect(projectStorage.get('openai@work')).resolves.toBeUndefined();
    await expect(projectStorage.get('openai')).resolves.toBeUndefined();
  });

  test('modify updates active machine entry in project layer without touching global base entry', async () => {
    const paths = await makePaths();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    const projectStorage = new AuthFileStorage(paths.authFile('project'));
    const oauth = (access: string, refresh: string, expires = 2_000_000_000_000) => ({
      type: 'oauth' as const,
      access,
      refresh,
      expires,
    });

    await projectStorage.set('anthropic#agent', oauth('agent-stale', 'agent-old-refresh', 1));
    await globalStorage.set('anthropic', oauth('ant-global', 'ant-global-refresh'));
    const store = new LayeredCredentialStore({ paths, machineId: 'agent' });

    await store.modify('anthropic', async (current) => {
      expect(current).toMatchObject({ type: 'oauth', access: 'agent-stale' });
      return oauth('agent-fresh', 'agent-new-refresh', 3_000_000_000_000);
    });

    await expect(projectStorage.get('anthropic#agent')).resolves.toMatchObject({
      access: 'agent-fresh',
      refresh: 'agent-new-refresh',
    });
    await expect(globalStorage.get('anthropic')).resolves.toMatchObject({
      access: 'ant-global',
      refresh: 'ant-global-refresh',
    });
  });

  test('peekStored and modify fall back to base OAuth when active profile api_key is unset $VAR', async () => {
    const paths = await makePaths();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    const projectStorage = new AuthFileStorage(paths.authFile('project'));
    await globalStorage.set('openai@work', { type: 'api_key', key: '$UNSET_WORK_OPENAI' });
    await projectStorage.set('openai', { type: 'api_key', key: '$UNSET_PROJECT_OPENAI' });
    await globalStorage.set('openai', {
      type: 'oauth',
      access: 'base-stale',
      refresh: 'base-old-refresh',
      expires: 1,
    });

    const store = new LayeredCredentialStore({
      paths,
      env: {},
      defaultProfile: 'work',
      defaultWriteScope: 'project',
    });

    await expect(store.peekStored('openai')).resolves.toMatchObject({
      scope: 'global',
      key: 'openai',
      credential: { type: 'oauth', access: 'base-stale', refresh: 'base-old-refresh' },
    });

    await store.modify('openai', async (current) => {
      expect(current).toMatchObject({ type: 'oauth', access: 'base-stale' });
      return {
        type: 'oauth',
        access: 'base-fresh',
        refresh: 'base-new-refresh',
        expires: 3_000_000_000_000,
      };
    });

    await expect(globalStorage.get('openai')).resolves.toMatchObject({
      access: 'base-fresh',
      refresh: 'base-new-refresh',
    });
    await expect(globalStorage.get('openai@work')).resolves.toEqual({
      type: 'api_key',
      key: '$UNSET_WORK_OPENAI',
    });
    await expect(projectStorage.get('openai')).resolves.toEqual({
      type: 'api_key',
      key: '$UNSET_PROJECT_OPENAI',
    });
  });
});
