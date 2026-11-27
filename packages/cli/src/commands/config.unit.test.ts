import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  return { paths, runCmd };
};

const writeReviewerMachine = async (paths: ScopePaths): Promise<void> => {
  const machineDir = join(paths.machinesDir('project'), 'reviewer');
  await mkdir(machineDir, { recursive: true });
  await writeFile(join(machineDir, 'index.ts'), 'export default {};\n', 'utf8');
  await writeFile(
    join(machineDir, 'machine.zf.json'),
    JSON.stringify({
      id: 'reviewer',
      version: '1.0.0',
      entry: './index.ts',
      defaults: { maxSteps: 5, thinking: 'low' },
    }),
    'utf8',
  );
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

  test('writes durable, authProfile, and auth keys at settings top level', async () => {
    const { paths, runCmd } = await createHarness();
    await runCmd(['config', 'set', 'durable.mode=ephemeral', '--scope', 'project', '--json']);
    await runCmd(['config', 'set', 'durable.restartLimit=4', '--scope', 'project', '--json']);
    await runCmd(['config', 'set', 'authProfile=work', '--scope', 'project', '--json']);
    await runCmd(['config', 'set', 'auth.openai=corp', '--scope', 'project', '--json']);

    const raw = JSON.parse(await readFile(paths.settingsFile('project'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(raw['durable']).toEqual({ mode: 'ephemeral', restartLimit: 4 });
    expect(raw['authProfile']).toBe('work');
    expect(raw['auth']).toEqual({ openai: 'corp' });
    expect(raw['defaults']).toBeUndefined();
  });

  test('supports --machine across set, get, and inspect with machine defaults cascade', async () => {
    const { paths, runCmd } = await createHarness();
    await writeReviewerMachine(paths);

    await runCmd([
      'config',
      'set',
      'model=openai/gpt-4o',
      '--machine',
      'reviewer',
      '--scope',
      'project',
    ]);
    await runCmd(['config', 'set', 'thinking=high', '--machine', 'reviewer', '--scope', 'global']);

    const projectRaw = JSON.parse(await readFile(paths.settingsFile('project'), 'utf8')) as {
      machines?: Record<string, Record<string, unknown>>;
    };
    expect(projectRaw.machines?.['reviewer']).toEqual({
      model: { provider: 'openai', id: 'gpt-4o' },
    });

    const gotSteps = await runCmd(['config', 'get', 'maxSteps', '--machine', 'reviewer', '--json']);
    expect(JSON.parse(gotSteps.stdout)).toMatchObject({
      machine: 'reviewer',
      key: 'maxSteps',
      value: 5,
      provenance: { level: 'machine-default' },
    });

    const inspected = await runCmd(['config', 'inspect', '--machine', 'reviewer', '--json']);
    const payload = JSON.parse(inspected.stdout) as {
      machine: string;
      config: Record<string, unknown>;
      provenance: Record<string, { level: string }>;
    };
    expect(payload.machine).toBe('reviewer');
    expect(payload.config['model']).toEqual({ provider: 'openai', id: 'gpt-4o' });
    expect(payload.config['thinking']).toBe('high');
    expect(payload.provenance['model.provider']?.level).toBe('project-machine');
    expect(payload.provenance['thinking']?.level).toBe('global-machine');
  });
});
