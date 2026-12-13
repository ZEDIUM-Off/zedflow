import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { AuthFileStorage, ModelRegistry, type Provider } from '@zf/ai';
import { createLocalTuiAuth, openProject } from '@zf/cli';
import { ScopePaths } from '@zf/config';
import { createFakeKitActors } from '@zf/kit';
import { runTui, type TuiAuthCapability } from '@zf/tui';
import { expect, onTestFinished, test } from 'vite-plus/test';
import { peer, project } from '../../packages/cli/tests/clients/fixtures.ts';
import { createTerminal } from '../../packages/tui/tests/support/fake-terminal.ts';

const startTui = async (
  env: Record<string, string>,
  config?: string,
): Promise<{
  readonly client: Awaited<ReturnType<typeof peer>>;
  readonly target: { readonly projectId: string; readonly runId: string };
  readonly press: (...keys: string[]) => void;
  readonly screen: () => string;
}> => {
  const base = await project(config);
  const host = await openProject({ ...base, env, kitActors: createFakeKitActors().actors });
  const client = await peer(host);
  const started = await client.start?.({
    projectId: 'project',
    machineId: 'agent',
    requestId: 'tui-start',
  });
  if (!started) {
    throw new Error('Expected run launch');
  }
  const target = { projectId: started.projectId, runId: started.runId };
  await expect.poll(async () => (await client.read(target)).status).toBe('waiting');
  const terminal = createTerminal();
  terminal.screen.columns = 100;
  terminal.screen.rows = 36;
  const abort = new AbortController();
  const done = runTui(client, target, { terminal, signal: abort.signal });
  onTestFinished(async () => {
    abort.abort();
    await done;
  });
  const press = (...keys: string[]) => {
    for (const key of keys) {
      terminal.state.input?.(key);
    }
  };
  await expect.poll(() => terminal.screen.text()).toContain('anthropic/claude-sonnet-4-6');
  return { client, target, press, screen: () => terminal.screen.text() };
};

const fakeChatGptOAuthProvider = (): Provider => ({
  id: 'openai',
  name: 'OpenAI',
  auth: {
    oauth: {
      name: 'OpenAI (ChatGPT subscription)',
      loginLabel: 'Sign in with ChatGPT',
      signedInLabel: 'Signed in with ChatGPT',
      isSubscription: true,
      login: async (interaction, options) => {
        options?.getDeviceId?.();
        interaction.notify({
          type: 'auth_url',
          url: 'oauth-fixture://auth.example.test/chatgpt/start',
          instructions: 'Sign in with ChatGPT in your browser.',
        });
        const code = await interaction.prompt({
          type: 'manual_code',
          message: 'Paste the authorization code (or full redirect URL):',
        });
        return {
          type: 'oauth',
          access: `chatgpt-access-${code}`,
          refresh: `chatgpt-refresh-${code}`,
          expires: 9_999_999_999,
        };
      },
      refresh: async (cred) => cred,
      toAuth: async (cred) => ({ apiKey: cred.access }),
    },
  },
  getModels: () => [],
  stream: () => {
    throw new Error('stream unused in workflow test');
  },
  streamSimple: () => {
    throw new Error('streamSimple unused in workflow test');
  },
});

test('TUI over ZCP opens authenticated-only picker, cycles from unauthenticated default, and checks manual /model', async () => {
  const { client, target, press, screen } = await startTui(
    { OPENAI_API_KEY: 'sk-tui-only-openai' },
    `export default { modelCatalog: { models: ['anthropic/claude-sonnet-4-6', 'openai/gpt-4o', 'openai/gpt-4.1'] } };`,
  );

  press('\u000c');
  await expect.poll(screen).toContain('2 available models');
  expect(screen()).toContain('openai/gpt-4o');
  expect(screen()).toContain('openai/gpt-4.1');
  expect(screen()).not.toContain('anthropic/claude-haiku-4-5');
  press('\u001b');

  press('\u0010');
  await expect.poll(async () => (await client.read(target)).data['model']).toBe('openai/gpt-4.1');

  press('\u0010');
  await expect.poll(async () => (await client.read(target)).data['model']).toBe('openai/gpt-4o');

  press('/model anthropic/claude-sonnet-4-6', '\r');
  await expect.poll(screen).toContain('rejected');
  expect((await client.read(target)).data['model']).toBe('openai/gpt-4o');

  press('/model openai/gpt-4.1', '\r');
  await expect.poll(async () => (await client.read(target)).data['model']).toBe('openai/gpt-4.1');
});

test('TUI over ZCP refuses /login locally and shows host login guidance when host has zero credentials', async () => {
  const { client, target, press, screen } = await startTui({});
  const beforeVersion = (await client.read(target)).version;
  press('\u000c');
  await expect.poll(screen).toContain('zf auth login <provider> --oauth');
  press('/login openai', '\r');
  await expect.poll(screen).toContain('OAuth login is only available in a local zf tui session');
  expect((await client.read(target)).version).toBe(beforeVersion);
});

const createLocalAuth = (paths: ScopePaths): TuiAuthCapability =>
  createLocalTuiAuth({
    paths,
    env: {},
    createRegistry: (credentials, authContext) =>
      new ModelRegistry({
        includeBuiltins: false,
        providers: [fakeChatGptOAuthProvider()],
        credentials,
        authContext,
      }),
  });

const startLocalOAuthTui = async () => {
  const base = await project();
  const paths = new ScopePaths({ cwd: base.cwd, globalDir: base.globalDir });
  const host = await openProject({ ...base, kitActors: createFakeKitActors().actors });
  const started = await host.start?.({
    projectId: 'project',
    machineId: 'agent',
    requestId: 'local-tui-oauth',
  });
  if (!started) {
    throw new Error('Expected run launch');
  }
  const target = { projectId: started.projectId, runId: started.runId };
  await expect.poll(async () => (await host.read(target)).status).toBe('waiting');
  const terminal = createTerminal();
  terminal.screen.columns = 100;
  terminal.screen.rows = 36;
  const abort = new AbortController();
  const done = runTui(host, target, {
    terminal,
    signal: abort.signal,
    auth: createLocalAuth(paths),
  });
  onTestFinished(async () => {
    abort.abort();
    await done;
  });
  const press = (...keys: string[]) => {
    for (const key of keys) {
      terminal.state.input?.(key);
    }
  };
  await expect.poll(() => terminal.screen.text()).toContain('anthropic/claude-sonnet-4-6');
  return {
    host,
    paths,
    target,
    press,
    screen: () => terminal.screen.text(),
    rawOutput: () => terminal.output.join(''),
  };
};

test('local TUI /login openai stores 0o600 credentials and makes built-in openai/gpt-6.3-astra selectable in Ctrl+L', async () => {
  const { host, paths, target, press, screen, rawOutput } = await startLocalOAuthTui();

  press('\u000c');
  await expect.poll(screen).toContain('Run /login to authenticate a provider.');

  press('/login openai', '\r');
  await expect.poll(screen).toContain('Sign in with ChatGPT');
  const secret = 'http://localhost:1455/auth/callback?code=astra-secret-42';
  press(`\u001b[200~${secret}\u001b[201~`, '\r');
  await expect.poll(screen).toContain('Signed in with ChatGPT');

  expect(rawOutput()).not.toContain('astra-secret-42');
  expect((await host.read(target)).data['model']).toBe('anthropic/claude-sonnet-4-6');
  expect((await stat(paths.authFile('global'))).mode & 0o777).toBe(0o600);
  expect((await stat(join(paths.globalDir, 'device-id'))).mode & 0o777).toBe(0o600);
  expect(await new AuthFileStorage(paths.authFile('global')).get('openai')).toMatchObject({
    type: 'oauth',
    access: `chatgpt-access-${secret}`,
  });

  press('\u000c');
  await expect.poll(screen).toContain('available models');
  press('gpt-6.3-astra');
  await expect.poll(screen).toContain('openai/gpt-6.3-astra');
  press('\r');
  await expect
    .poll(async () => (await host.read(target)).data['model'])
    .toBe('openai/gpt-6.3-astra');
});
