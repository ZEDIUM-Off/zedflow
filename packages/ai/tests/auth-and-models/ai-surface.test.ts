import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fauxAssistantMessage, fauxProvider, isModelType } from '@earendil-works/pi-ai';
import {
  AuthFileStorage,
  AuthValueResolver,
  classifyProviderError,
  CredentialBarrier,
  formatAuthKey,
  inferModelCapabilities,
  LayeredCredentialStore,
  ModelRegistry,
  parseAuthKey,
  parseModelsConfig,
  supportsCapability,
} from '@zf/ai';
import { AtomicConfigWriter, ConfigValidationError, ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';

const tempDirs: string[] = [];

const makeWorkspace = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-ai-business-'));
  tempDirs.push(root);
  return new ScopePaths({ cwd: join(root, 'repo'), globalDir: join(root, 'global') });
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('AI auth and model registry surface', () => {
  test('writes global and project auth.json with 0600 permissions and resolves env > project > global', async () => {
    const paths = await makeWorkspace();
    const globalAuth = new AuthFileStorage(paths.authFile('global'));
    const projectAuth = new AuthFileStorage(paths.authFile('project'));

    await globalAuth.set('openai', { type: 'api_key', key: 'sk-global-openai' });
    await globalAuth.set('anthropic', { type: 'api_key', key: 'sk-global-anthropic' });
    await globalAuth.set('google', { type: 'api_key', key: '$GOOGLE_TOKEN_REF' });
    await projectAuth.set('openai', { type: 'api_key', key: 'sk-project-openai' });
    await projectAuth.set('anthropic', { type: 'api_key', key: '!secret-tool anthropic' });

    expect((await stat(paths.authFile('global'))).mode & 0o777).toBe(0o600);
    expect((await stat(paths.authFile('project'))).mode & 0o777).toBe(0o600);

    const env = { OPENAI_API_KEY: 'sk-env-openai', GOOGLE_TOKEN_REF: 'sk-env-google' };
    const resolver = new AuthValueResolver({
      env,
      commandRunner: async (cmd) =>
        cmd === 'secret-tool anthropic' ? 'sk-cmd-anthropic' : undefined,
    });
    const store = new LayeredCredentialStore({ paths, env, resolver });

    await expect(store.resolveWithProvenance('openai')).resolves.toMatchObject({
      scope: 'env',
      credential: { type: 'api_key', key: 'sk-env-openai' },
    });
    await expect(store.resolveWithProvenance('anthropic')).resolves.toMatchObject({
      scope: 'project',
      credential: { type: 'api_key', key: 'sk-cmd-anthropic' },
    });
    await expect(store.resolveWithProvenance('google')).resolves.toMatchObject({
      scope: 'global',
      credential: { type: 'api_key', key: 'sk-env-google' },
    });

    const piStore = store.toPiCredentialStore();
    await expect(piStore.read('anthropic')).resolves.toEqual({
      type: 'api_key',
      key: 'sk-cmd-anthropic',
    });
  });

  test('isolates sealed secrets in CredentialBarrier and scrubs trace and error diagnostics', () => {
    const barrier = new CredentialBarrier();
    barrier.seal('openai', {
      apiKey: 'sk-live-barrier-secret-001',
      refresh: 'oauth-refresh-secret-002',
      headers: { 'x-org-key': 'org-secret-003' },
    });

    const rawTrace = {
      step: 'model.call',
      apiKey: 'sk-live-barrier-secret-001',
      refresh: 'oauth-refresh-secret-002',
      detail: 'header org-secret-003 rejected',
    };
    expect(() => barrier.assertNoSecrets(rawTrace)).toThrow(/Credential barrier violation/);

    const safeTrace = barrier.sanitizeForTrace(rawTrace);
    expect(() => barrier.assertNoSecrets(safeTrace)).not.toThrow();
    expect(JSON.stringify(safeTrace)).not.toContain('sk-live-barrier-secret-001');
    expect(JSON.stringify(safeTrace)).not.toContain('org-secret-003');

    const error = Object.assign(new Error('429 rate limit using sk-live-barrier-secret-001'), {
      status: 429,
    });
    const diagnostic = classifyProviderError(error, 'openai', barrier);
    expect(diagnostic).toMatchObject({ kind: 'rate_limit', retryable: true, provider: 'openai' });
    expect(diagnostic.message).not.toContain('sk-live-barrier-secret-001');
  });

  test('merges global and project models.json into ModelRegistry, checks capabilities, and rejects invalid shapes', async () => {
    const paths = await makeWorkspace();
    const writer = new AtomicConfigWriter();

    await writer.writeJson(paths.modelsFile('global'), {
      providers: {
        studio: {
          baseUrl: 'https://global.studio.example/v1',
          models: [
            { id: 'chat-fast', reasoning: false },
            { id: 'render-v1', type: 'image', output: ['image'] },
            { id: 'router-v1', type: 'classifier', contextWindow: 8192 },
          ],
        },
      },
    });
    await writer.writeJson(paths.modelsFile('project'), {
      providers: {
        studio: {
          baseUrl: 'https://project.studio.example/v1',
          models: [{ id: 'chat-fast', name: 'Studio Chat Fast (Project)', reasoning: true }],
        },
      },
    });

    const registry = new ModelRegistry({ includeBuiltins: false });
    await registry.loadFromPaths(paths);

    const chat = registry.resolve('studio/chat-fast');
    const image = registry.resolve({ provider: 'studio', id: 'render-v1' });
    const classifier = registry.resolve('studio/router-v1');

    expect(chat.name).toBe('Studio Chat Fast (Project)');
    expect(chat.baseUrl).toBe('https://project.studio.example/v1');
    expect(inferModelCapabilities(chat)).toEqual(['chat']);
    expect(supportsCapability(image, 'image')).toBe(true);
    expect(supportsCapability(classifier, 'classify')).toBe(true);
    expect(supportsCapability(chat, 'image')).toBe(false);

    expect(() => registry.resolve(undefined)).toThrow(/never selects a default/i);
    expect(() => parseModelsConfig({ providers: { broken: { models: [{ id: '' }] } } })).toThrow(
      ConfigValidationError,
    );
  });

  test('resolves a fauxProvider model and executes a scripted completion through Pi Models', async () => {
    const paths = await makeWorkspace();
    const store = new LayeredCredentialStore({ paths });
    const faux = fauxProvider({
      provider: 'faux',
      models: [{ id: 'faux-chat-1', name: 'Faux Chat 1', reasoning: true }],
    });
    faux.setResponses([fauxAssistantMessage('hello from faux model')]);

    const registry = new ModelRegistry({
      includeBuiltins: false,
      credentials: store.toPiCredentialStore(),
      providers: [faux.provider],
    });

    const resolved = registry.resolve('faux/faux-chat-1');
    expect(supportsCapability(resolved, 'chat')).toBe(true);
    expect(isModelType(resolved, 'chat')).toBe(true);
    if (!isModelType(resolved, 'chat')) {
      return;
    }

    const message = await registry.piModels.complete(resolved, {
      messages: [{ role: 'user', content: 'Say hello', timestamp: Date.now() }],
    });
    expect(message.stopReason).toBe('stop');
    expect(message.content).toEqual([{ type: 'text', text: 'hello from faux model' }]);
    expect(faux.state.callCount).toBe(1);
  });

  test('resolves profile bindings over machine keys and env/project/global fallback', async () => {
    const paths = await makeWorkspace();
    const globalAuth = new AuthFileStorage(paths.authFile('global'));
    const projectAuth = new AuthFileStorage(paths.authFile('project'));

    const workKey = formatAuthKey('openai', { profile: 'work' });
    expect(parseAuthKey(workKey)).toEqual({
      rawKey: 'openai@work',
      providerId: 'openai',
      profile: 'work',
    });

    await globalAuth.set('openai', { type: 'api_key', key: 'sk-global-base' });
    await globalAuth.set(workKey, { type: 'api_key', key: 'sk-work-global' });
    await projectAuth.set(formatAuthKey('openai', { machineId: 'review' }), {
      type: 'api_key',
      key: 'sk-review-openai',
    });
    await projectAuth.set(formatAuthKey('anthropic', { machineId: 'review' }), {
      type: 'api_key',
      key: 'sk-review-anthropic',
    });
    await projectAuth.set('google', { type: 'api_key', key: 'sk-project-google' });
    await globalAuth.set('deepseek', { type: 'api_key', key: 'sk-global-deepseek' });

    const store = new LayeredCredentialStore({
      paths,
      env: { OPENAI_API_KEY: 'sk-env', ANTHROPIC_API_KEY: 'sk-env-ant', GROQ_API_KEY: 'sk-env-g' },
      machineId: 'review',
      providerProfiles: { openai: 'work' },
    });

    await expect(store.resolveWithProvenance('openai')).resolves.toMatchObject({
      key: 'openai@work',
      profile: 'work',
      scope: 'global',
      credential: { type: 'api_key', key: 'sk-work-global' },
    });
    await expect(store.resolveWithProvenance('anthropic')).resolves.toMatchObject({
      key: 'anthropic#review',
      machineId: 'review',
      scope: 'project',
      credential: { type: 'api_key', key: 'sk-review-anthropic' },
    });
    await expect(store.resolveWithProvenance('groq')).resolves.toMatchObject({ scope: 'env' });
    await expect(store.resolveWithProvenance('google')).resolves.toMatchObject({
      scope: 'project',
    });
    await expect(store.resolveWithProvenance('deepseek')).resolves.toMatchObject({
      scope: 'global',
    });
  });

  test('discovers profile/machine-only providers in list() and returns full metadata in listEntries()', async () => {
    const paths = await makeWorkspace();
    const globalAuth = new AuthFileStorage(paths.authFile('global'));
    const projectAuth = new AuthFileStorage(paths.authFile('project'));

    await globalAuth.set(formatAuthKey('openai', { profile: 'work' }), {
      type: 'api_key',
      key: 'sk-openai-work',
    });
    await projectAuth.set(formatAuthKey('anthropic', { machineId: 'review' }), {
      type: 'api_key',
      key: 'sk-anthropic-review',
    });
    await globalAuth.set(formatAuthKey('google', { machineId: 'other' }), {
      type: 'api_key',
      key: 'sk-google-other',
    });

    const store = new LayeredCredentialStore({
      paths,
      env: { XAI_API_KEY: 'sk-xai-env' },
      machineId: 'review',
      defaultProfile: 'work',
    });

    await expect(store.list()).resolves.toEqual([
      { providerId: 'anthropic', type: 'api_key' },
      { providerId: 'openai', type: 'api_key' },
      { providerId: 'xai', type: 'api_key' },
    ]);

    const entries = await store.listEntries();
    expect(
      entries.map((entry) => [entry.key, entry.scope, entry.profile, entry.machineId]),
    ).toEqual([
      ['anthropic#review', 'project', undefined, 'review'],
      ['google#other', 'global', undefined, 'other'],
      ['openai@work', 'global', 'work', undefined],
      ['xai', 'env', undefined, undefined],
    ]);
    expect(entries[0]).toMatchObject({
      providerId: 'anthropic',
      source: paths.authFile('project'),
    });
    expect(entries[3]).toMatchObject({ providerId: 'xai', source: 'XAI_API_KEY' });
  });
});
