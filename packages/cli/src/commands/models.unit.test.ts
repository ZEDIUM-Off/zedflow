import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { ModelsCommand } from './models.ts';

const dirs: string[] = [];

const createHarness = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-models-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const runCmd = async (argv: readonly string[], env: Readonly<Record<string, string>> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await new ModelsCommand().execute(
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

describe('ModelsCommand', () => {
  test('lists custom models from models.json and checks model capabilities and auth', async () => {
    const { paths, runCmd } = await createHarness();
    await mkdir(paths.projectDir, { recursive: true });
    await writeFile(
      paths.modelsFile('project'),
      JSON.stringify({
        providers: {
          acme: {
            baseUrl: 'https://acme.example.invalid/v1',
            api: 'openai-completions',
            models: [{ id: 'acme-fast', name: 'Acme Fast', reasoning: true }],
          },
        },
      }),
      'utf8',
    );

    const listed = await runCmd(['models', 'list', '--provider', 'acme', '--json']);
    expect(listed.code).toBe(0);
    const listPayload = JSON.parse(listed.stdout) as {
      models: { ref: string; capabilities: string[] }[];
    };
    expect(listPayload.models).toHaveLength(1);
    expect(listPayload.models[0]?.ref).toBe('acme/acme-fast');

    const checked = await runCmd(['models', 'check', 'acme/acme-fast', '--json'], {
      ACME_API_KEY: 'sk-acme-env',
    });
    expect(checked.code).toBe(0);
    expect(checked.stdout).not.toContain('sk-acme-env');
    expect(JSON.parse(checked.stdout)).toMatchObject({
      ref: 'acme/acme-fast',
      authenticated: true,
      authScope: 'env',
    });
  });
});
