import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import type { PnpmRunner } from './context.ts';
import { PackagesCommand } from './packages.ts';

const dirs: string[] = [];

const createHarness = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-pkg-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const calls: { args: readonly string[]; cwd: string }[] = [];
  const pnpmRunner: PnpmRunner = {
    run: async (args, dir) => {
      calls.push({ args, cwd: dir });
      if (args[0] === 'list') {
        return {
          exitCode: 0,
          stdout: JSON.stringify([{ name: 'demo', dependencies: {} }]),
          stderr: '',
        };
      }
      return { exitCode: 0, stdout: `ok ${args.join(' ')}`, stderr: '' };
    },
  };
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
      },
      parseCliArgs(argv),
    );
    return { code, stdout: out.join(''), stderr: err.join('') };
  };
  return { paths, calls, runCmd };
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
  test('delegates add, list, and remove to injectable PnpmRunner with scope routing', async () => {
    const { paths, calls, runCmd } = await createHarness();

    expect((await runCmd(['packages', 'add', '@acme/flow', '--json'])).code).toBe(0);
    expect((await runCmd(['packages', 'list', '--scope', 'global', '--json'])).code).toBe(0);
    expect((await runCmd(['packages', 'remove', '@acme/flow', '--json'])).code).toBe(0);

    expect(calls).toEqual([
      { args: ['add', '@acme/flow'], cwd: paths.cwd },
      { args: ['list', '--depth=0', '--json'], cwd: paths.globalDir },
      { args: ['remove', '@acme/flow'], cwd: paths.cwd },
    ]);
  });
});
