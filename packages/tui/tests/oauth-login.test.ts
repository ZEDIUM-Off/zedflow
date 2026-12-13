import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { TuiAuthCapability, TuiAuthProvider } from '../src/index.ts';
import { runTui } from '../src/index.ts';
import { agentView, fakeClient, target } from './support/fake-client.ts';
import { createTerminal } from './support/fake-terminal.ts';

const flush = () => vi.advanceTimersByTimeAsync(50);
const sessions: { abort: AbortController; done: Promise<void> }[] = [];

const providers: readonly TuiAuthProvider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic (Claude Pro/Max)',
    isSubscription: true,
    status: { kind: 'configured', type: 'oauth', source: 'OAuth' },
  },
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT subscription)',
    loginLabel: 'Sign in with ChatGPT',
    signedInLabel: 'Signed in with ChatGPT',
    isSubscription: true,
  },
];

const open = (options: {
  readonly auth?: TuiAuthCapability;
  readonly models?: readonly { provider: string; id: string; name?: string }[];
  readonly columns?: number;
  readonly rows?: number;
}) => {
  const fake = fakeClient(agentView());
  vi.spyOn(fake.client, 'query').mockImplementation(() =>
    Promise.resolve({ items: [...(options.models ?? [])] }),
  );
  const terminal = createTerminal();
  terminal.screen.columns = options.columns ?? 100;
  terminal.screen.rows = options.rows ?? 38;
  const abort = new AbortController();
  const done = runTui(fake.client, target, {
    terminal,
    signal: abort.signal,
    ...(options.auth ? { auth: options.auth } : {}),
  });
  sessions.push({ abort, done });
  const press = (...keys: string[]) => {
    for (const key of keys) {
      terminal.state.input?.(key);
    }
  };
  return {
    ...fake,
    abort,
    terminal,
    press,
    events: () => fake.state.sent.map((entry) => entry.event),
    screen: () => terminal.screen.text(),
    rawOutput: () => terminal.output.join(''),
  };
};

const stubHeadlessOsc52 = (): readonly string[] => {
  vi.stubEnv('DISPLAY', '');
  vi.stubEnv('WAYLAND_DISPLAY', '');
  vi.stubEnv('TERMUX_VERSION', '');
  vi.stubEnv('WT_SESSION', '');
  vi.stubEnv('SSH_CONNECTION', 'fixture');
  const osc52: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk, encoding, callback) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    if (text.includes('\u001b]52;')) {
      osc52.push(text);
      return true;
    }
    if (typeof encoding === 'function') {
      return originalWrite(chunk, encoding);
    }
    return originalWrite(chunk, encoding, callback);
  });
  return osc52;
};

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  for (const { abort } of sessions) {
    abort.abort();
  }
  await Promise.all(sessions.splice(0).map(({ done }) => done));
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('advertises /login in /help and refuses remote /login without sending ZCP events', async () => {
  const remote = open({});
  await flush();

  remote.press('/help', '\r');
  await flush();
  expect(remote.screen()).toContain('/login');

  remote.press('/login openai', '\r');
  await flush();
  expect(remote.events()).toEqual([]);
  expect(remote.screen()).toContain('OAuth login is only available in a local zf tui session');

  remote.press('\u000c');
  await flush();
  expect(remote.screen()).toContain('zf auth login <provider> --oauth');
});

test('guides local users to /login when catalog is empty and supports selector + masked ChatGPT callback', async () => {
  let receivedCallback = '';
  const auth: TuiAuthCapability = {
    listProviders: async () => providers,
    login: async (_id, interaction) => {
      interaction.notify({
        type: 'auth_url',
        url: 'oauth-fixture://auth.example.test/chatgpt/authorize?state=transient-1',
        instructions: 'Complete sign-in in your browser.',
      });
      receivedCallback = await interaction.prompt({
        type: 'manual_code',
        message: 'Paste the authorization code (or full redirect URL):',
        placeholder: 'http://localhost:1455/auth/callback?code=...',
      });
    },
  };
  const app = open({ auth });
  await flush();

  app.press('\u000c');
  await flush();
  expect(app.screen()).toContain('Run /login to authenticate a provider.');

  app.press('/login', '\r');
  await flush();
  expect(app.screen()).toContain('OpenAI (ChatGPT subscription)');
  app.press('chatgpt', '\r');
  await flush();
  expect(app.screen()).toContain('Sign in with ChatGPT');
  expect(app.screen()).toContain(
    'oauth-fixture://auth.example.test/chatgpt/authorize?state=transient-1',
  );

  const secretCallback = 'http://localhost:1455/auth/callback?code=secret-oauth-code-999';
  app.press(`\u001b[200~${secretCallback}\u001b[201~`, '\r');
  await flush();

  expect(receivedCallback).toBe(secretCallback);
  expect(app.events()).toEqual([]);
  expect(app.screen()).toContain('Signed in with ChatGPT');
  expect(app.screen()).not.toContain('transient-1');
  expect(app.rawOutput()).not.toContain('secret-oauth-code-999');

  app.press('\u001b[A');
  await flush();
  expect(app.screen()).not.toContain('secret-oauth-code-999');
  app.press('/inspect', '\r');
  await flush();
  expect(app.screen()).not.toContain('secret-oauth-code-999');
});

test('supports /login openai direct start and browser-callback race aborting only prompt.signal', async () => {
  let finishCallback!: () => void;
  const auth: TuiAuthCapability = {
    listProviders: async () => providers,
    login: async (_id, interaction) => {
      interaction.notify({
        type: 'auth_url',
        url: 'oauth-fixture://auth.example.test/callback-race',
      });
      const promptAbort = new AbortController();
      const manual = interaction.prompt({
        type: 'manual_code',
        message: 'Paste callback URL:',
        signal: promptAbort.signal,
      });
      await new Promise<void>((resolve) => {
        finishCallback = resolve;
      });
      promptAbort.abort();
      await manual.catch(() => undefined);
    },
  };
  const app = open({ auth });
  await flush();

  app.press('/login openai', '\r');
  await flush();
  expect(app.screen()).toContain('Sign in with ChatGPT');
  expect(app.screen()).toContain('Paste callback URL:');

  finishCallback();
  await flush();
  expect(app.screen()).toContain('Signed in with ChatGPT');
  expect(app.events()).toEqual([]);
});

const selectText = (app: ReturnType<typeof open>, token: string): void => {
  const rows = app.screen().split('\n');
  const row = rows.findIndex((line) => line.includes(token));
  const col = rows[row]?.indexOf(token) ?? -1;
  expect(row).toBeGreaterThanOrEqual(0);
  expect(col).toBeGreaterThanOrEqual(0);
  app.press(
    `\u001b[<0;${col + 1};${row + 1}M`,
    `\u001b[<32;${col + token.length};${row + 1}M`,
    `\u001b[<0;${col + token.length};${row + 1}m`,
  );
};

test('copies the sign-in URL via Ctrl+X in a small SSH terminal with manual prompt active', async () => {
  const osc52 = stubHeadlessOsc52();
  const longUrl =
    'oauth-fixture://auth.example.test/api/accounts/authorize?client_id=dynamic_agent_client&scope=openid+profile+email+offline_access+resource.invoke+chatgpt.tokens.use.direct&state=ssh-state-1234567890&code_challenge=challenge-abcdef0123456789';
  const auth: TuiAuthCapability = {
    listProviders: async () => providers,
    login: async (_id, interaction) => {
      interaction.notify({
        type: 'auth_url',
        url: longUrl,
        instructions: 'Complete sign-in in your browser.',
      });
      await interaction.prompt({
        type: 'manual_code',
        message: 'Paste the final redirect URL:',
        placeholder: 'http://127.0.0.1:1455/auth/callback',
      });
    },
  };
  const app = open({ auth, columns: 80, rows: 24 });
  await flush();

  selectText(app, 'Zedflow');
  await flush();

  app.press('/login openai', '\r');
  await flush();
  expect(app.screen()).toContain('ctrl+x to copy');
  expect(app.screen()).toContain('Paste the final redirect URL:');

  app.press('secret-callback-draft', '\u0018');
  await flush();
  expect(osc52).toEqual([`\u001b]52;c;${Buffer.from(longUrl).toString('base64')}\u0007`]);
  expect(app.rawOutput()).not.toContain('\u001b]52;');
  expect(app.screen()).toContain('Copied URL to clipboard');
  expect(app.rawOutput()).not.toContain('secret-callback-draft');

  app.press('\u001b');
  await flush();
  expect(app.screen()).toContain('Login cancelled');

  app.press('\u001b[<0;1;1M', '\u001b[<0;1;1m');
  await flush();
  app.press('\u0018');
  await flush();
  expect(osc52).toHaveLength(1);
  expect(app.rawOutput()).not.toContain('\u001b]52;');
});

const deviceProvider: TuiAuthProvider = {
  id: 'device',
  name: 'Device\u001b]52;c;ZXZpbA==\u0007 Provider\u202e',
  loginLabel: 'Sign in\u001b[2J',
};

test('handles select, text, device_code, info, progress, and scrubs terminal injections and secret errors', async () => {
  const answers: string[] = [];
  const auth: TuiAuthCapability = {
    listProviders: async () => [deviceProvider],
    login: async (_id, interaction) => {
      interaction.notify({
        type: 'device_code',
        userCode: 'WXYZ-9876',
        verificationUri: 'oauth-fixture://auth.example.test/device',
      });
      interaction.notify({
        type: 'info',
        message: 'Approve device\u001b]52;c;YmFk\u0007',
        links: [{ label: 'Docs', url: 'oauth-fixture://auth.example.test/docs' }],
      });
      interaction.notify({ type: 'progress', message: 'Waiting...' });
      answers.push(
        await interaction.prompt({
          type: 'select',
          message: 'Tenant',
          options: [
            { id: 'personal', label: 'Personal' },
            { id: 'corp', label: 'Corporate' },
          ],
        }),
      );
      answers.push(await interaction.prompt({ type: 'text', message: 'Domain' }));
      throw new Error('upstream refused token=sk-super-secret-leak');
    },
  };
  const app = open({ auth });
  await flush();

  app.press('/login device', '\r');
  await flush();
  expect(app.screen()).toContain('WXYZ-9876');
  expect(app.rawOutput()).not.toContain('\u001b]52;');
  expect(app.rawOutput()).not.toContain('\u202e');

  app.press('\u001b[B', '\r');
  await flush();
  app.press('acme.test', '\r');
  await flush();

  expect(answers).toEqual(['corp', 'acme.test']);
  expect(app.screen()).toContain('OAuth login failed.');
  expect(app.screen()).not.toContain('WXYZ-9876');
  expect(app.rawOutput()).not.toContain('sk-super-secret-leak');
});

test('aborts login on Escape, Ctrl+C, and detach while ignoring late completion', async () => {
  const signals: AbortSignal[] = [];
  const resolvers: (() => void)[] = [];
  const auth: TuiAuthCapability = {
    listProviders: async () => providers,
    login: (_id, interaction) => {
      signals.push(interaction.signal);
      return new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
    },
  };
  const app = open({ auth });
  await flush();

  app.press('/login openai', '\r');
  await flush();
  app.press('\u001b');
  await flush();
  expect(signals[0]?.aborted).toBe(true);
  expect(app.screen()).toContain('Login cancelled');

  app.press('/login openai', '\r');
  await flush();
  app.press('\u0003');
  await flush();
  expect(signals[1]?.aborted).toBe(true);

  app.press('/login openai', '\r');
  await flush();
  app.abort.abort();
  await flush();
  expect(signals[2]?.aborted).toBe(true);

  for (const resolve of resolvers) {
    resolve();
  }
  await flush();
  expect(app.events()).toEqual([]);
});
