import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { ConfigCommand } from './config.ts';

const dirs: string[] = [];
const createHarness = async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-config-cmd-'));
  dirs.push(root);
  const paths = new ScopePaths({ cwd: join(root, 'project'), globalDir: join(root, 'global') });
  await mkdir(paths.cwd, { recursive: true });
  await mkdir(paths.globalDir, { recursive: true });
  const runCmd = async (argv: readonly string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await new ConfigCommand().execute(
      {
        paths,
        env: {},
        presenter: new CliPresenter({
          stdout: { write: (chunk) => out.push(chunk) },
          stderr: { write: (chunk) => err.push(chunk) },
          json: true,
        }),
      },
      parseCliArgs(argv),
    );
    return { code, stdout: out.join(''), stderr: err.join('') };
  };
  return { paths, runCmd };
};

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('ConfigCommand', () => {
  test('gets and inspects with provenance/redaction, rejects writers and writes no files', async () => {
    const { paths, runCmd } = await createHarness();
    expect((await runCmd(['config', 'set', 'thinking=high'])).code).toBe(1);
    expect(await readdir(paths.cwd)).toEqual([]);
    await writeFile(paths.configFile('global'), `export default { thinking: 'low' };`);
    await writeFile(
      paths.configFile('project'),
      `export default { thinking: 'high', defaults: { apiKey: 'secret' } };`,
    );
    expect(JSON.parse((await runCmd(['config', 'get', 'thinking'])).stdout)).toMatchObject({
      key: 'thinking',
      value: 'high',
      provenance: { level: 'project', scope: 'project' },
    });
    const inspected = await runCmd(['config', 'inspect', '--set', 'thinking=medium']);
    expect(JSON.parse(inspected.stdout)).toMatchObject({
      config: { thinking: 'medium', apiKey: '[REDACTED]' },
    });
    expect(inspected.stdout).not.toContain('secret');
    expect((await runCmd(['config', 'get'])).code).toBe(1);
    expect(JSON.parse((await runCmd(['config', 'get', 'missing'])).stdout)).toMatchObject({
      value: null,
    });
  });

  test('validates roots and all machine schemas with nonzero exit and structured issues', async () => {
    const { paths, runCmd } = await createHarness();
    expect((await runCmd(['config', 'validate'])).code).toBe(0);
    expect(
      JSON.parse((await runCmd(['config', 'get', 'maxTurns', '--machine', 'agent'])).stdout),
    ).toMatchObject({ machine: 'agent', value: 12 });
    await writeFile(
      paths.configFile('project'),
      `export default { machineConfigs: { agent: { maxTurns: 0 } } };`,
    );
    const invalid = await runCmd(['config', 'validate', '--machine', 'agent']);
    expect(invalid.code).toBe(1);
    expect(JSON.parse(invalid.stdout)).toMatchObject({
      valid: false,
      issues: [expect.objectContaining({ path: 'maxTurns' })],
    });
    await writeFile(paths.configFile('project'), `export default { unknown: true };`);
    const root = await runCmd(['config', 'validate']);
    expect(root.code).toBe(1);
    expect(JSON.parse(root.stdout)).toMatchObject({
      valid: false,
      issues: [expect.objectContaining({ code: 'unrecognized_keys' })],
    });
  });
});
