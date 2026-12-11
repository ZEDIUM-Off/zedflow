import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import {
  AuthFileStorage,
  type AuthInteraction,
  type CredentialStore,
  ModelRegistry,
  type Provider,
} from '@zf/ai';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { TerminalAuthInteraction } from './auth-interaction.ts';
import { AuthCommand, type AuthCommandOptions } from './auth.ts';

const dirs: string[] = [];

const makeFakeOAuthProvider = (
  id: string,
  onDeviceId?: (deviceId: string | undefined) => void,
): Provider => ({
  id,
  name: `Fake ${id}`,
  auth: {
    oauth: {
      name: `${id} OAuth`,
      login: async (interaction, options) => {
        onDeviceId?.(options?.getDeviceId?.());
        interaction.notify({
          type: 'auth_url',
          url: `https://auth.example.test/${id}`,
          instructions: 'Enter code',
        });
        const code = await interaction.prompt({ type: 'manual_code', message: 'Code' });
        return {
          type: 'oauth',
          access: `access-${code}`,
          refresh: `refresh-${code}`,
          expires: 9_999_999_999,
        };
      },
      refresh: async (cred) => cred,
      toAuth: async (cred) => ({ apiKey: cred.access }),
    },
  },
  getModels: () => [],
  stream: () => {
    throw new Error('stream unused in auth test');
  },
  streamSimple: () => {
    throw new Error('streamSimple unused in auth test');
  },
});

const createHarness = async (options: AuthCommandOptions = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'zf-auth-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const cmd = new AuthCommand(options);
  const runCmd = async (
    argv: readonly string[],
    extra: {
      readonly env?: Readonly<Record<string, string>>;
      readonly authInteraction?: AuthInteraction;
    } = {},
  ) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await cmd.execute(
      {
        paths,
        presenter: new CliPresenter({
          stdout: { write: (chunk) => out.push(chunk) },
          stderr: { write: (chunk) => err.push(chunk) },
          json: argv.includes('--json'),
        }),
        env: extra.env ?? {},
        ...(extra.authInteraction !== undefined ? { authInteraction: extra.authInteraction } : {}),
      },
      parseCliArgs(argv),
    );
    return { code, stdout: out.join(''), stderr: err.join('') };
  };
  return { paths, runCmd };
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('AuthCommand', () => {
  test('stores 0o600 credentials on login, reports status without secrets, and logs out', async () => {
    const { paths, runCmd } = await createHarness();
    const secret = 'sk-never-print-this-secret';

    const login = await runCmd(['auth', 'login', 'openai', '--key', secret, '--json']);
    expect(login.code).toBe(0);
    expect(login.stdout).not.toContain(secret);
    expect((await stat(paths.authFile('global'))).mode & 0o777).toBe(0o600);

    const status = await runCmd(['auth', 'status', '--json']);
    expect(status.code).toBe(0);
    expect(status.stdout).not.toContain(secret);
    expect(JSON.parse(status.stdout)).toMatchObject({
      providers: [{ key: 'openai', provider: 'openai', type: 'api_key', scope: 'global' }],
    });

    const logout = await runCmd(['auth', 'logout', 'openai', '--json']);
    expect(logout.code).toBe(0);
    expect(JSON.parse(logout.stdout)).toMatchObject({ ok: true, key: 'openai', removed: true });
    expect(JSON.parse((await runCmd(['auth', 'status', '--json'])).stdout)).toEqual({
      providers: [],
    });
  });

  test('supports --profile and --machine scoped login and logout', async () => {
    const { runCmd } = await createHarness();

    const pLogin = await runCmd([
      'auth',
      'login',
      'openai',
      '--key',
      'sk-work',
      '--profile',
      'work',
      '--json',
    ]);
    expect(pLogin.code).toBe(0);
    expect(JSON.parse(pLogin.stdout)).toMatchObject({
      ok: true,
      key: 'openai@work',
      profile: 'work',
    });

    const mLogin = await runCmd([
      'auth',
      'login',
      'anthropic',
      '--key',
      'sk-rev',
      '--machine',
      'reviewer',
      '--scope',
      'project',
      '--json',
    ]);
    expect(mLogin.code).toBe(0);
    expect(JSON.parse(mLogin.stdout)).toMatchObject({
      ok: true,
      key: 'anthropic#reviewer',
      machineId: 'reviewer',
    });

    const pLogout = await runCmd(['auth', 'logout', 'openai', '--profile', 'work', '--json']);
    expect(JSON.parse(pLogout.stdout)).toMatchObject({
      ok: true,
      key: 'openai@work',
      removed: true,
    });
  });

  test('reports all entries and effective machine credentials in auth status --machine', async () => {
    const { paths, runCmd } = await createHarness();
    await runCmd(['auth', 'login', 'openai', '--key', 'sk-work', '--profile', 'work']);
    await runCmd(['auth', 'login', 'anthropic', '--key', 'sk-rev', '--machine', 'reviewer']);
    await mkdir(join(paths.cwd, '.zedflow'), { recursive: true });
    await writeFile(
      paths.configFile('project'),
      "export default { machineConfigs: { reviewer: { authProfile: 'work' } } };",
      'utf8',
    );

    const status = await runCmd(['auth', 'status', '--machine', 'reviewer', '--json']);
    expect(status.code).toBe(0);
    const parsed = JSON.parse(status.stdout) as {
      machineId: string;
      providers: { key: string }[];
      effective: { key: string; provider: string }[];
    };
    expect(parsed.machineId).toBe('reviewer');
    expect(parsed.providers.map((entry) => entry.key)).toEqual([
      'anthropic#reviewer',
      'openai@work',
    ]);
    expect(parsed.effective).toEqual([
      expect.objectContaining({ provider: 'anthropic', key: 'anthropic#reviewer' }),
      expect.objectContaining({ provider: 'openai', key: 'openai@work' }),
    ]);
  });

  test('rejects conflicting --profile/--machine and --key/--oauth flags', async () => {
    const { runCmd } = await createHarness();

    await expect(
      runCmd(['auth', 'login', 'openai', '--key', 'x', '--profile', 'p', '--machine', 'm']),
    ).rejects.toThrow(/Cannot specify both --profile and --machine/);
    await expect(runCmd(['auth', 'login', 'openai', '--key', 'x', '--oauth'])).rejects.toThrow(
      /Cannot specify both --key and --oauth/,
    );
  });

  test('runs --oauth login with authInteraction and persists under target key', async () => {
    const { paths, runCmd } = await createHarness({
      createRegistry: (credentials: CredentialStore) =>
        new ModelRegistry({
          credentials,
          includeBuiltins: false,
          providers: [makeFakeOAuthProvider('custom-oauth')],
        }),
    });

    const notified: string[] = [];
    const authInteraction: AuthInteraction = {
      notify: (event) => {
        notified.push(event.type);
      },
      prompt: async () => 'oauth-secret-code-42',
    };

    const res = await runCmd(
      [
        'auth',
        'login',
        'custom-oauth',
        '--oauth',
        '--profile',
        'corp',
        '--scope',
        'project',
        '--json',
      ],
      { authInteraction },
    );
    expect(res.code).toBe(0);
    expect(notified).toEqual(['auth_url']);
    expect(res.stdout).not.toContain('oauth-secret-code-42');
    expect(JSON.parse(res.stdout)).toMatchObject({
      ok: true,
      key: 'custom-oauth@corp',
      type: 'oauth',
    });
    expect(
      await new AuthFileStorage(paths.authFile('project')).get('custom-oauth@corp'),
    ).toMatchObject({
      type: 'oauth',
      access: 'access-oauth-secret-code-42',
    });
  });

  test('runs --oauth login with TerminalAuthInteraction and passes stable device ID', async () => {
    const deviceIds: (string | undefined)[] = [];
    const { paths, runCmd } = await createHarness({
      createRegistry: (credentials: CredentialStore) =>
        new ModelRegistry({
          credentials,
          includeBuiltins: false,
          providers: [makeFakeOAuthProvider('openai', (id) => deviceIds.push(id))],
        }),
    });

    const rendered: string[] = [];
    const presenter = new CliPresenter({ stdout: { write: (chunk) => rendered.push(chunk) } });
    const input = new PassThrough();
    const output = new PassThrough();
    const authInteraction = new TerminalAuthInteraction(presenter, { input, output });

    const pending = runCmd(['auth', 'login', 'openai', '--oauth', '--json'], { authInteraction });
    input.write('terminal-code-1\n');
    const first = await pending;

    const input2 = new PassThrough();
    const authInteraction2 = new TerminalAuthInteraction(presenter, { input: input2, output });
    const pending2 = runCmd(['auth', 'login', 'openai', '--oauth', '--json'], {
      authInteraction: authInteraction2,
    });
    input2.write('terminal-code-2\n');
    const second = await pending2;

    expect(first.code).toBe(0);
    expect(second.code).toBe(0);
    expect(rendered.join('')).toContain('https://auth.example.test/openai');
    expect(deviceIds).toHaveLength(2);
    expect(deviceIds[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(deviceIds[1]).toBe(deviceIds[0]);
    expect(await new AuthFileStorage(paths.authFile('global')).get('openai')).toMatchObject({
      type: 'oauth',
      access: 'access-terminal-code-2',
    });
  });
});
