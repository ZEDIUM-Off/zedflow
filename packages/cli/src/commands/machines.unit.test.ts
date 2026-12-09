import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { MachinesCommand } from './machines.ts';

const dirs: string[] = [];

const createHarness = async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-machines-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const cmd = new MachinesCommand();
  const runCmd = async (argv: readonly string[]) => {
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
        env: {},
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

describe('MachinesCommand', () => {
  test('supports list, info, validate, graph, and simulate lifecycle', async () => {
    const { paths, runCmd } = await createHarness();
    await writeFile(
      join(paths.cwd, 'flow.ts'),
      `import { createMachine } from 'xstate';
export default createMachine({ id: 'demo-flow', initial: 'idle', states: { idle: {} } });`,
    );
    await writeFile(
      paths.configFile('project'),
      `import machine from './flow.ts'; export default { machines: { 'demo-flow': machine } };`,
    );
    expect((await runCmd(['machines', 'init', 'demo-flow'])).code).toBe(1);

    const listed = await runCmd(['machines', 'list', '--json']);
    const listData = JSON.parse(listed.stdout) as { machines: { id: string; scope: string }[] };
    expect(listData.machines.some((m) => m.id === 'demo-flow' && m.scope === 'project')).toBe(true);
    expect(listData.machines.some((m) => m.id === 'agent' && m.scope === 'builtin')).toBe(true);

    const info = await runCmd(['machines', 'info', 'demo-flow', '--json']);
    expect(JSON.parse(info.stdout)).toMatchObject({ id: 'demo-flow', scope: 'project' });

    const validated = await runCmd(['machines', 'validate', 'demo-flow', '--json']);
    expect(validated.code).toBe(0);
    expect(JSON.parse(validated.stdout)).toMatchObject({ id: 'demo-flow', valid: true });

    const graph = await runCmd(['machines', 'graph', './flow.ts', '--format', 'mermaid']);
    expect(graph.code).toBe(0);
    expect(graph.stdout).toContain('stateDiagram-v2');

    const sim = await runCmd(['machines', 'simulate', 'demo-flow', '--json']);
    expect(sim.code).toBe(0);
    expect(JSON.parse(sim.stdout)).toMatchObject({ id: 'demo-flow', initial: 'idle' });
  });

  test('graphs built-in agent machine showing callingModel and executingTools states', async () => {
    const { runCmd } = await createHarness();
    const listed = await runCmd(['machines', 'list', '--json']);
    const listData = JSON.parse(listed.stdout) as { machines: { id: string; scope: string }[] };
    expect(listData.machines.filter((m) => m.scope === 'builtin').map((m) => m.id)).toEqual([
      'agent',
    ]);

    const graph = await runCmd(['machines', 'graph', 'agent', '--format', 'mermaid']);
    expect(graph.code).toBe(0);
    expect(graph.stdout).toContain('stateDiagram-v2');
    expect(graph.stdout).toContain('callingModel');
    expect(graph.stdout).toContain('executingTools');
  });
});
