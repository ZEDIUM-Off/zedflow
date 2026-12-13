import {
  createProvider,
  envApiKeyAuth,
  type Credential,
  type CredentialStore,
  type Model,
  type Provider,
} from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { describe, expect, test, vi } from 'vite-plus/test';
import { createHostAuthContext } from '../auth/host-auth-context.ts';
import { RegistryModelAvailability } from './availability.ts';
import { RegistryModelCatalog } from './catalog.ts';
import { ModelRegistry } from './registry.ts';

const chatModel = (provider: string, id: string, name = id): Model<'openai-completions'> => ({
  id,
  name,
  api: 'openai-completions',
  provider,
  baseUrl: 'https://private.invalid/v1',
  headers: { authorization: 'Bearer private-header-secret' },
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128_000,
  maxTokens: 4_096,
});

const memoryCredentials = (initial: Readonly<Record<string, Credential>> = {}): CredentialStore => {
  const map = new Map<string, Credential>(Object.entries(initial));
  return {
    read: async (id) => map.get(id),
    list: async () =>
      [...map.entries()].map(([providerId, cred]) => ({ providerId, type: cred.type })),
    modify: async (id, fn) => {
      const next = await fn(map.get(id));
      if (next === undefined) {
        map.delete(id);
      } else {
        map.set(id, next);
      }
      return next;
    },
    delete: async (id) => {
      map.delete(id);
    },
  };
};

describe('RegistryModelAvailability', () => {
  test('stays lazy at construction and isolates per-provider auth faults', async () => {
    const read = vi.fn(async (providerId: string): Promise<Credential | undefined> => {
      if (providerId === 'broken') {
        throw new Error('corrupt command credential');
      }
      if (providerId === 'good') {
        return { type: 'api_key', key: 'sk-good-secret' };
      }
      return undefined;
    });
    const credentials: CredentialStore = {
      read,
      list: async () => [],
      modify: async () => undefined,
      delete: async () => undefined,
    };
    const registry = new ModelRegistry({
      includeBuiltins: false,
      credentials,
      authContext: createHostAuthContext({}),
      globalConfig: {
        providers: {
          broken: { models: [{ id: 'fail' }] },
          good: {
            baseUrl: 'https://private.invalid',
            headers: { 'x-secret': 'secret-header' },
            models: [
              { id: 'chat-a', name: 'Chat A' },
              { id: 'img-a', type: 'image' },
            ],
          },
          unauth: { models: [{ id: 'chat-b' }] },
        },
      },
    });

    const availability = new RegistryModelAvailability(registry);
    expect(read).not.toHaveBeenCalled();

    const available = await availability.listAvailable();
    expect(available).toEqual([{ provider: 'good', id: 'chat-a', name: 'Chat A', type: 'chat' }]);
    expect(JSON.stringify(available)).not.toMatch(/sk-good|private\.invalid|secret-header/u);

    read.mockClear();
    expect(await availability.isAvailable('good/chat-a')).toBe(true);
    expect(read).toHaveBeenCalled();
    expect(read.mock.calls.every(([providerId]) => providerId === 'good')).toBe(true);
    expect(await availability.isAvailable('good/img-a')).toBe(false);
    expect(await availability.isAvailable('broken/fail')).toBe(false);
    expect(await availability.isAvailable('unauth/chat-b')).toBe(false);
    expect(await availability.isAvailable('invalid-ref')).toBe(false);
    expect(await availability.isAvailable('missing/chat')).toBe(false);
  });

  test('supports OAuth filterModels without network refresh', async () => {
    const refresh = vi.fn(async () => {
      throw new Error('OAuth refresh must never run during availability checks');
    });
    const oauthProvider: Provider = createProvider({
      id: 'oauth-p',
      name: 'OAuth Provider',
      api: openAICompletionsApi(),
      auth: {
        oauth: {
          name: 'OAuth',
          login: async () => ({ type: 'oauth', access: 'a', refresh: 'r', expires: 1 }),
          refresh,
          toAuth: async (cred) => ({ apiKey: cred.access }),
        },
      },
      models: [chatModel('oauth-p', 'allowed'), chatModel('oauth-p', 'filtered')],
      filterModels: (models, credential) => {
        const ids =
          credential?.type === 'oauth' && Array.isArray(credential['availableModelIds'])
            ? (credential['availableModelIds'] as readonly string[])
            : [];
        return models.filter((model) => ids.includes(model.id));
      },
    });
    const registry = new ModelRegistry({
      includeBuiltins: false,
      providers: [oauthProvider],
      credentials: memoryCredentials({
        'oauth-p': {
          type: 'oauth',
          access: 'oauth-access-secret',
          refresh: 'oauth-refresh-secret',
          expires: 1,
          availableModelIds: ['allowed'],
        },
      }),
      authContext: createHostAuthContext({}),
    });

    const availability = new RegistryModelAvailability(registry);
    const items = await availability.listAvailable();
    expect(items).toEqual([{ provider: 'oauth-p', id: 'allowed', name: 'allowed', type: 'chat' }]);
    expect(refresh).not.toHaveBeenCalled();
    expect(JSON.stringify(items)).not.toMatch(/secret|private\.invalid|availableModelIds/u);
    expect(await availability.isAvailable('oauth-p/filtered')).toBe(false);
  });

  test('supports host env and keyless custom providers while excluding unauthenticated keyed providers', async () => {
    const envProvider: Provider = createProvider({
      id: 'env-p',
      name: 'Env Provider',
      api: openAICompletionsApi(),
      auth: { apiKey: envApiKeyAuth('Env', ['SYNTHETIC_TEST_KEY']) },
      models: [chatModel('env-p', 'org/nested', 'Nested')],
    });
    const registry = new ModelRegistry({
      includeBuiltins: false,
      providers: [envProvider],
      credentials: memoryCredentials(),
      authContext: createHostAuthContext({ SYNTHETIC_TEST_KEY: 'sk-synthetic-env' }),
      globalConfig: {
        providers: {
          keyless: { authHeader: false, models: [{ id: 'local-chat', name: 'Local' }] },
          keyed: { models: [{ id: 'locked-chat' }] },
        },
      },
    });

    const availability = new RegistryModelAvailability(registry);
    expect(await availability.listAvailable()).toEqual([
      { provider: 'env-p', id: 'org/nested', name: 'Nested', type: 'chat' },
      { provider: 'keyless', id: 'local-chat', name: 'Local', type: 'chat' },
    ]);
    expect(await availability.isAvailable('env-p/org/nested')).toBe(true);
    expect(await availability.isAvailable('keyed/locked-chat')).toBe(false);
    expect(await availability.listAvailable({ provider: 'keyless' })).toEqual([
      { provider: 'keyless', id: 'local-chat', name: 'Local', type: 'chat' },
    ]);
  });

  test('distinguishes registered, policy-allowed, and currently available models', async () => {
    const registry = new ModelRegistry({
      includeBuiltins: false,
      modelCatalog: { disabled: ['keyless/blocked'] },
      credentials: memoryCredentials(),
      authContext: createHostAuthContext({}),
      globalConfig: {
        providers: {
          keyless: { authHeader: false, models: [{ id: 'ok' }, { id: 'blocked' }] },
          unauth: { models: [{ id: 'idle' }] },
        },
      },
    });
    const catalog = new RegistryModelCatalog(registry);
    const availability = new RegistryModelAvailability(registry);

    expect(registry.list().map((m) => `${m.provider}/${m.id}`)).toEqual([
      'keyless/ok',
      'keyless/blocked',
      'unauth/idle',
    ]);
    expect(
      catalog
        .list()
        .filter((m) => m.enabled)
        .map((m) => `${m.provider}/${m.id}`),
    ).toEqual(['keyless/ok', 'unauth/idle']);
    expect((await availability.listAvailable()).map((m) => `${m.provider}/${m.id}`)).toEqual([
      'keyless/ok',
      'keyless/blocked',
    ]);
  });
});
