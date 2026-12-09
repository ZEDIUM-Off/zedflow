import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, readdir, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { createFakeKitActors } from '@zf/kit';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { RunCommand } from './run.ts';

const dirs: string[] = [];

const createHarness = async (replies: readonly string[]) => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-run-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const fake = createFakeKitActors({ modelResponses: replies.map((text) => ({ text })) });
  const cmd = new RunCommand();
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
        kitActors: fake.actors,
      },
      parseCliArgs(argv),
    );
    return { code, stdout: out.join(''), stderr: err.join('') };
  };
  return { paths, fake, runCmd };
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('RunCommand', () => {
  test('executes durable agent run, writes checkpoint & trace, and resumes cleanly', async () => {
    const { runCmd } = await createHarness(['First reply', 'Second reply']);

    const first = await runCmd(['run', 'agent', '--prompt', 'Hello', '--json']);
    expect(first.code).toBe(0);
    const firstData = JSON.parse(first.stdout) as {
      runId: string;
      status: string;
      durable: boolean;
      lastReply: string;
      turnCount: number;
      traceFile: string;
    };
    expect(firstData.durable).toBe(true);
    expect(firstData.status).toBe('waiting');
    expect(firstData.lastReply).toBe('First reply');
    expect(firstData.turnCount).toBe(1);
    await expect(access(firstData.traceFile)).resolves.toBeUndefined();

    const resumed = await runCmd([
      'run',
      'agent',
      '--resume',
      firstData.runId,
      '--prompt',
      'Follow up',
      '--json',
    ]);
    expect(resumed.code).toBe(0);
    const resumedData = JSON.parse(resumed.stdout) as { lastReply: string; turnCount: number };
    expect(resumedData.lastReply).toBe('Second reply');
    expect(resumedData.turnCount).toBe(2);
  });

  test('supports --ephemeral mode without creating persistent run files', async () => {
    const { paths, runCmd } = await createHarness(['Ephemeral answer']);

    const res = await runCmd(['run', 'agent', '--prompt', 'Quick', '--ephemeral', '--json']);
    expect(res.code).toBe(0);
    const data = JSON.parse(res.stdout) as {
      durable: boolean;
      lastReply: string;
      traceFile?: string;
    };
    expect(data.durable).toBe(false);
    expect(data.lastReply).toBe('Ephemeral answer');
    expect(data.traceFile).toBeUndefined();
    await expect(access(paths.runsDir('project'))).rejects.toThrow();
  });

  test('deduplicates start and resume retries with --request-id and accepts --restart-limit', async () => {
    const { fake, runCmd } = await createHarness(['Turn 1', 'Turn 2', 'Unexpected turn 3']);
    const startArgs = [
      'run',
      'agent',
      '--prompt',
      'Hello',
      '--request-id',
      'req-start-1',
      '--restart-limit',
      '2',
      '--json',
    ];
    const first = JSON.parse((await runCmd(startArgs)).stdout) as {
      runId: string;
      turnCount: number;
      lastReply: string;
    };
    const retryStart = JSON.parse((await runCmd(startArgs)).stdout) as {
      runId: string;
      turnCount: number;
      lastReply: string;
    };
    expect(retryStart.runId).toBe(first.runId);
    expect(retryStart.turnCount).toBe(1);
    expect(retryStart.lastReply).toBe('Turn 1');
    expect(fake.modelCaller.calls).toHaveLength(1);

    const resumeArgs = [
      'run',
      'agent',
      '--resume',
      first.runId,
      '--prompt',
      'Next',
      '--request-id',
      'req-turn-2',
      '--json',
    ];
    const resumed = JSON.parse((await runCmd(resumeArgs)).stdout) as {
      turnCount: number;
      lastReply: string;
    };
    const retryResume = JSON.parse((await runCmd(resumeArgs)).stdout) as {
      turnCount: number;
      lastReply: string;
    };
    expect(resumed).toMatchObject({ turnCount: 2, lastReply: 'Turn 2' });
    expect(retryResume).toMatchObject({ turnCount: 2, lastReply: 'Turn 2' });
    expect(fake.modelCaller.calls).toHaveLength(2);
  });

  test('applies durable.dir and durable.restartLimit from zedflow.config.ts', async () => {
    const { paths, runCmd } = await createHarness(['Configured reply']);
    const customDir = join(paths.cwd, 'alt-runs');
    await mkdir(join(paths.cwd, '.zedflow'), { recursive: true });
    await writeFile(
      paths.configFile('project'),
      'export default ' +
        JSON.stringify({ durable: { mode: 'durable', dir: customDir, restartLimit: 3 } }),
      'utf8',
    );

    const res = await runCmd(['run', 'agent', '--prompt', 'Hello', '--json']);
    expect(res.code).toBe(0);
    const data = JSON.parse(res.stdout) as {
      durable: boolean;
      traceFile: string;
      status: string;
      lastReply: string;
    };
    expect(data.status).toBe('waiting');
    expect(data.lastReply).toBe('Configured reply');
    expect(data.durable).toBe(true);
    expect(data.traceFile.startsWith(customDir)).toBe(true);
    await expect(access(data.traceFile)).resolves.toBeUndefined();
  });
  test('runs the agent with durable and auth profile harness settings without leaking them into input', async () => {
    const { paths, runCmd } = await createHarness(['Configured reply']);
    await writeFile(
      paths.configFile('project'),
      `export default {
      durable: { mode: 'durable' }, authProfile: 'work', auth: { openai: 'work' },
    };`,
    );
    const result = await runCmd(['run', 'agent', '--prompt', 'Hello', '--json']);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: 'waiting',
      lastReply: 'Configured reply',
      durable: true,
    });
  });

  test('filters root model and thinking for strict custom machine and package schemas', async () => {
    const { paths, runCmd } = await createHarness([]);
    await writeFile(
      paths.configFile('project'),
      `
import { createMachine } from 'xstate';
import { z } from 'zod';
import { defineConfig } from '@zf/config';
import { defineMachinePackage } from '@zf/kit';
const configSchema = z.object({ count: z.number().default(7) }).strict();
const custom = Object.assign(createMachine({ id: 'custom', context: ({ input }) => {
  const { tools, prompt, ...config } = input;
  return configSchema.parse(config);
}, initial: 'done', states: { done: { type: 'final', output: ({ context }) => context } } }), { configSchema });
const packaged = defineMachinePackage({ id: 'packaged', description: 'Strict package',
  config: defineConfig({ schema: configSchema }), createLogic: () => custom });
export default { model: 'openai/test', thinking: 'high', machines: { custom, packaged } };`,
    );
    for (const id of ['custom', 'packaged']) {
      const result = await runCmd(['run', id, '--json']);
      expect(result.code).toBe(0);
      expect(result.stderr).toBe('');
      expect(JSON.parse(result.stdout)).toMatchObject({ status: 'done', output: { count: 7 } });
    }
  });

  test('returns exit 1 and a clean summary when a machine settles in error', async () => {
    const { paths, runCmd } = await createHarness([]);
    await writeFile(
      join(paths.cwd, 'broken.ts'),
      `import { createMachine } from 'xstate';
export default createMachine({ id: 'broken', context: () => { throw new Error('Bad machine input'); } });`,
    );
    for (const json of [false, true]) {
      const result = await runCmd(['run', './broken.ts', ...(json ? ['--json'] : [])]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('Bad machine input');
      expect(result.stderr).not.toContain('at ');
      if (json) {
        expect(JSON.parse(result.stdout)).toMatchObject({ status: 'error' });
        expect(JSON.parse(result.stderr)).toMatchObject({
          ok: false,
          error: 'Machine "./broken.ts" failed: Bad machine input',
        });
      } else {
        expect(result.stdout).toContain('status: error');
      }
    }
  });

  test('runs a direct TS machine with inline inferred tools durably and no manifests', async () => {
    const { paths } = await createHarness([]);
    await writeFile(
      join(paths.cwd, 'direct.ts'),
      `
import { createMachine } from 'xstate';
import { toolCall } from '@zf/kit';
import { defineTool } from '@zf/tools';
const echo = defineTool({ name: 'echo', description: 'Echo', replay: 'safe',
run: async (input: { text: string }): Promise<{ text: string }> => ({ text: input.text }) });
const machine = createMachine({ id: 'direct', context: { result: null }, initial: 'working', states: {
working: { invoke: { src: 'toolCall', input: { toolCallId: 'echo-1', name: 'echo', arguments: { text: 'loaded' } }, onDone: ({ output }) => ({ target: 'done', context: { result: output } }) } },
done: { type: 'final', output: ({ context }) => context.result } } }).provide({ actors: { toolCall } });
export default Object.assign(machine, { tools: [echo] });`,
    );
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        fileURLToPath(new URL('../../bin/zf.ts', import.meta.url)),
        'run',
        './direct.ts',
        '--cwd',
        paths.cwd,
        '--global-dir',
        paths.globalDir,
        '--json',
      ],
      { cwd: paths.globalDir },
    );
    expect(await readdir(join(paths.cacheDir('project'), 'tool-schemas'))).not.toHaveLength(0);
    await expect(access(join(paths.globalDir, '.zedflow', 'cache'))).rejects.toThrow();
    expect(JSON.parse(stdout)).toMatchObject({
      status: 'done',
      state: 'done',
      durable: true,
      output: { ok: true, name: 'echo', output: { text: 'loaded' } },
    });
  });
});
