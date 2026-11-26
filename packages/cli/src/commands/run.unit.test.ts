import { access, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { createFakeKitActors } from '@zf/kit';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { RunCommand } from './run.ts';

const dirs: string[] = [];

const createHarness = async (replies: readonly string[]) => {
  const root = await mkdtemp(join(tmpdir(), 'zf-run-cmd-'));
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
});
