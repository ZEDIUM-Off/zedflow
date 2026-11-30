import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import type { GitRunner, PnpmRunner } from './context.ts';
import { PackagesCommand } from './packages.ts';

const dirs: string[] = [];

const createFakePnpm = (calls: { args: readonly string[]; cwd: string }[]): PnpmRunner => ({
  run: async (args, dir) => {
    calls.push({ args, cwd: dir });
    if (args[0] === 'add' && args[1] !== undefined) {
      const spec = args[1];
      const splitAt = spec.startsWith('@')
        ? spec.indexOf('@', spec.indexOf('/') + 1)
        : spec.indexOf('@');
      const name = splitAt === -1 ? spec : spec.slice(0, splitAt);
      const pkgDir = join(dir, 'node_modules', ...name.split('/'));
      await mkdir(pkgDir, { recursive: true });
      await writeFile(
        join(pkgDir, 'machine.zf.json'),
        JSON.stringify({ id: 'npm-flow', version: '1.0.0', entry: './index.ts' }),
        'utf8',
      );
    }
    return { exitCode: 0, stdout: 'ok', stderr: '' };
  },
});

const createFakeGit = (calls: { args: readonly string[]; cwd: string }[]): GitRunner => ({
  run: async (args, dir) => {
    calls.push({ args, cwd: dir });
    if (args[0] === 'clone' && args[2] !== undefined) {
      await mkdir(join(args[2], 'tools'), { recursive: true });
      await writeFile(
        join(args[2], 'tools', 'demo.zf.json'),
        JSON.stringify({ name: 'demoTool', description: 'Demo git tool' }),
        'utf8',
      );
    }
    return { exitCode: 0, stdout: 'ok', stderr: '' };
  },
});

const createHarness = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-pkg-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const pnpmCalls: { args: readonly string[]; cwd: string }[] = [];
  const gitCalls: { args: readonly string[]; cwd: string }[] = [];
  const pnpmRunner = createFakePnpm(pnpmCalls);
  const gitRunner = createFakeGit(gitCalls);

  const runCmd = async (argv: readonly string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await new PackagesCommand().execute(
      {
        paths,
        presenter: new CliPresenter({
          stdout: { write: (chunk) => out.push(chunk) },
          stderr: { write: (chunk) => err.push(chunk) },
          json: argv.includes('--json'),
        }),
        env: {},
        pnpmRunner,
        gitRunner,
      },
      parseCliArgs(argv),
    );
    return { code, stdout: out.join(''), stderr: err.join('') };
  };
  return { paths, pnpmCalls, gitCalls, runCmd };
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('PackagesCommand', () => {
  test('supports install/add, list across both scopes, update, and remove', async () => {
    const { paths, pnpmCalls, gitCalls, runCmd } = await createHarness();

    const addNpm = await runCmd(['packages', 'add', 'npm:@acme/flow@1.2.0', '--local', '--json']);
    expect(addNpm.code).toBe(0);
    expect(pnpmCalls[0]).toEqual({
      args: ['add', '@acme/flow@1.2.0'],
      cwd: paths.npmPackagesDir('project'),
    });

    const addGit = await runCmd([
      'packages',
      'install',
      'github.com/acme/tools-pack@v1.0.0',
      '--kind',
      'tools',
      '--scope',
      'global',
    ]);
    expect(addGit.code).toBe(0);
    expect(addGit.stdout).toContain('[tools]');
    expect(addGit.stdout).toContain('[git github.com/acme/tools-pack]');
    expect(gitCalls.some((call) => call.args[0] === 'clone')).toBe(true);

    const listAll = await runCmd(['packages', 'list']);
    expect(listAll.code).toBe(0);
    expect(listAll.stdout).toContain('project:');
    expect(listAll.stdout).toContain('global:');
    expect(listAll.stdout).toContain('[machines]');
    expect(listAll.stdout).toContain('[tools]');
    expect(listAll.stdout).toContain('[npm]');
    expect(listAll.stdout).toContain('pinned:1.2.0');
    expect(listAll.stdout).toContain('[git github.com/acme/tools-pack]');
    expect(listAll.stdout).toContain('1 machine, 0 tools, 0 actors');
    expect(listAll.stdout).toContain('0 machines, 1 tool, 0 actors');

    const listTools = await runCmd(['packages', 'list', '--kind', 'tools', '--json']);
    expect(listTools.code).toBe(0);
    expect(
      (JSON.parse(listTools.stdout) as { packages: { category: string }[] }).packages,
    ).toHaveLength(1);

    expect((await runCmd(['packages', 'update', '--scope', 'global', '--json'])).code).toBe(0);
    expect((await runCmd(['packages', 'remove', '@acme/flow', '--json'])).code).toBe(0);
    expect((await runCmd(['packages', 'remove', '@acme/flow'])).code).toBe(1);
    expect((await runCmd(['packages', 'unknown'])).code).toBe(1);
    await expect(runCmd(['packages', 'list', '--kind', 'invalid'])).rejects.toThrow(
      /Invalid --kind/,
    );
  });
});
