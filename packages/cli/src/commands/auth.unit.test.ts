import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { AuthCommand } from './auth.ts';

const dirs: string[] = [];

const createHarness = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-auth-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const runCmd = async (argv: readonly string[], env: Readonly<Record<string, string>> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await new AuthCommand().execute(
      {
        paths,
        presenter: new CliPresenter({
          stdout: { write: (chunk) => out.push(chunk) },
          stderr: { write: (chunk) => err.push(chunk) },
          json: argv.includes('--json'),
        }),
        env,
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

    const fileStats = await stat(paths.authFile('global'));
    expect(fileStats.mode & 0o777).toBe(0o600);

    const status = await runCmd(['auth', 'status', '--json']);
    expect(status.code).toBe(0);
    expect(status.stdout).not.toContain(secret);
    expect(JSON.parse(status.stdout)).toMatchObject({
      providers: [{ provider: 'openai', type: 'api_key', scope: 'global' }],
    });

    const logout = await runCmd(['auth', 'logout', 'openai', '--json']);
    expect(logout.code).toBe(0);
    expect(JSON.parse(logout.stdout)).toMatchObject({
      ok: true,
      provider: 'openai',
      removed: true,
    });

    const after = await runCmd(['auth', 'status', '--json']);
    expect(JSON.parse(after.stdout)).toEqual({ providers: [] });
  });
});
