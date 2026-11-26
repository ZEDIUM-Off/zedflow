import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { ConfigCommand } from './config.ts';

const dirs: string[] = [];

const createHarness = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-config-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const runCmd = async (argv: readonly string[], env: Readonly<Record<string, string>> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await new ConfigCommand().execute(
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
  return { runCmd };
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('ConfigCommand', () => {
  test('sets, gets, and inspects layered config with provenance and redaction', async () => {
    const { runCmd } = await createHarness();
    expect(
      (await runCmd(['config', 'set', 'thinking=low', '--scope', 'global', '--json'])).code,
    ).toBe(0);
    expect(
      (await runCmd(['config', 'set', 'thinking=high', '--scope', 'project', '--json'])).code,
    ).toBe(0);
    expect(
      (await runCmd(['config', 'set', 'apiKey=sk-secret-999', '--scope', 'project', '--json']))
        .code,
    ).toBe(0);

    const got = await runCmd(['config', 'get', 'thinking', '--json']);
    expect(got.code).toBe(0);
    expect(JSON.parse(got.stdout)).toMatchObject({
      key: 'thinking',
      value: 'high',
      provenance: { level: 'project-settings', scope: 'project' },
    });

    const inspected = await runCmd(['config', 'inspect', '--set', 'thinking=medium', '--json']);
    expect(inspected.code).toBe(0);
    expect(inspected.stdout).not.toContain('sk-secret-999');
    const data = JSON.parse(inspected.stdout) as {
      config: { thinking: string; apiKey: string };
      provenance: Record<string, { level: string }>;
    };
    expect(data.config.thinking).toBe('medium');
    expect(data.config.apiKey).toBe('[REDACTED]');
    expect(data.provenance['thinking']?.level).toBe('cli-override');
  });
});
