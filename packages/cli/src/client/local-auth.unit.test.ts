import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthFileStorage, ModelRegistry, type Provider } from '@zf/ai';
import { ScopePaths } from '@zf/config';
import type { TuiAuthEvent, TuiAuthInteraction } from '@zf/tui';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createLocalTuiAuth } from './local-auth.ts';

const dirs: string[] = [];

const makePaths = async (): Promise<ScopePaths> => {
  const root = await mkdtemp(join(tmpdir(), 'zf-local-auth-'));
  dirs.push(root);
  const cwd = join(root, 'project');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  return new ScopePaths({ cwd, globalDir });
};

const makeOAuthProvider = (
  id: string,
  hooks: {
    readonly onDeviceId?: (deviceId: string | undefined) => void;
    readonly login?: NonNullable<Provider['auth']['oauth']>['login'];
  } = {},
): Provider => ({
  id,
  name: `Fake ${id}`,
  auth: {
    oauth: {
      name: 'OpenAI (ChatGPT subscription)',
      loginLabel: 'Sign in with ChatGPT',
      signedInLabel: 'Signed in with ChatGPT',
      isSubscription: true,
      login:
        hooks.login ??
        (async (interaction, options) => {
          hooks.onDeviceId?.(options?.getDeviceId?.());
          interaction.notify({
            type: 'auth_url',
            url: 'https://auth.example.test/oauth',
            instructions: 'Complete sign-in',
          });
          const code = await interaction.prompt({
            type: 'manual_code',
            message: 'Paste callback',
          });
          return {
            type: 'oauth',
            access: `access-${code}`,
            refresh: `refresh-${code}`,
            expires: 9_999_999_999,
          };
        }),
      refresh: async (cred) => cred,
      toAuth: async (cred) => ({ apiKey: cred.access }),
    },
  },
  getModels: () => [],
  stream: () => {
    throw new Error('stream unused in local-auth test');
  },
  streamSimple: () => {
    throw new Error('streamSimple unused in local-auth test');
  },
});

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('LocalTuiAuth', () => {
  test('lists built-in OAuth providers including OpenAI ChatGPT and non-secret configured status', async () => {
    const paths = await makePaths();
    const storage = new AuthFileStorage(paths.authFile('global'));
    await storage.set('openai', {
      type: 'oauth',
      access: 'secret-access-token',
      refresh: 'secret-refresh-token',
      expires: 9_999_999_999,
    });
    await storage.set('anthropic', { type: 'api_key', key: '!touch should-not-run' });

    const auth = createLocalTuiAuth({ paths, env: {} });
    const providers = await auth.listProviders();
    const openai = providers.find((provider) => provider.id === 'openai');

    expect(openai).toMatchObject({
      id: 'openai',
      name: 'OpenAI (ChatGPT subscription)',
      loginLabel: 'Sign in with ChatGPT',
      isSubscription: true,
      status: { kind: 'configured', type: 'oauth', source: 'OAuth' },
    });
    expect(JSON.stringify(providers)).not.toContain('secret-access-token');
    expect(JSON.stringify(providers)).not.toContain(paths.globalDir);
  });

  const authWith = (paths: ScopePaths, provider: Provider) =>
    createLocalTuiAuth({
      paths,
      env: {},
      createRegistry: (credentials, authContext) =>
        new ModelRegistry({
          includeBuiltins: false,
          providers: [provider],
          credentials,
          authContext,
        }),
    });

  test('writes 0o600 global Zedflow auth.json with device id and scrubs failure errors', async () => {
    const paths = await makePaths();
    let seenDeviceId: string | undefined;
    const auth = authWith(
      paths,
      makeOAuthProvider('openai', {
        onDeviceId: (deviceId) => {
          seenDeviceId = deviceId;
        },
      }),
    );

    const events: TuiAuthEvent[] = [];
    const interaction: TuiAuthInteraction = {
      signal: new AbortController().signal,
      notify: (event) => events.push(event),
      prompt: async () => 'callback-code-77',
    };

    await auth.login('openai', interaction);

    expect(seenDeviceId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(events[0]).toMatchObject({ type: 'auth_url', url: 'https://auth.example.test/oauth' });
    expect((await stat(paths.authFile('global'))).mode & 0o777).toBe(0o600);
    expect((await stat(join(paths.globalDir, 'device-id'))).mode & 0o777).toBe(0o600);
    expect(await new AuthFileStorage(paths.authFile('global')).get('openai')).toMatchObject({
      type: 'oauth',
      access: 'access-callback-code-77',
      refresh: 'refresh-callback-code-77',
    });

    const failing = authWith(
      paths,
      makeOAuthProvider('openai', {
        login: async () => {
          throw new Error('oauth failed bearer=sk-leak-999');
        },
      }),
    );
    await expect(failing.login('openai', interaction)).rejects.toThrow(/^OAuth login failed$/u);
  });

  test('prevents late credential writes when interaction signal aborts mid-login', async () => {
    const paths = await makePaths();
    const abort = new AbortController();
    const provider = makeOAuthProvider('openai', {
      login: async () => {
        abort.abort();
        return {
          type: 'oauth',
          access: 'late-token',
          refresh: 'late-refresh',
          expires: 9_999_999_999,
        };
      },
    });
    const auth = createLocalTuiAuth({
      paths,
      env: {},
      createRegistry: (credentials, authContext) =>
        new ModelRegistry({
          includeBuiltins: false,
          providers: [provider],
          credentials,
          authContext,
        }),
    });

    await expect(
      auth.login('openai', {
        signal: abort.signal,
        notify: () => undefined,
        prompt: async () => 'ignored',
      }),
    ).rejects.toThrow('Login cancelled');
    expect(await new AuthFileStorage(paths.authFile('global')).get('openai')).toBeUndefined();
  });
});
