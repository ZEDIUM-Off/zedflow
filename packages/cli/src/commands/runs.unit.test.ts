import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { openFsBackend, RunIndex } from '@zf/durable';
import { createFakeKitActors } from '@zf/kit';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { RunCommand } from './run.ts';
import { RunsCommand } from './runs.ts';

const dirs: string[] = [];

const createHarness = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-runs-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const paths = new ScopePaths({ cwd, globalDir });
  const runCmd = async (argv: readonly string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await new RunsCommand().execute(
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

const seedIndexRuns = async (runsDir: string): Promise<void> => {
  const index = new RunIndex({ filePath: openFsBackend(runsDir).layout.indexFile() });
  const base = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:01:00.000Z' };
  await index.upsert({
    ...base,
    runId: 'run-1',
    machineId: 'agent',
    status: 'running',
    checkpointCount: 2,
  });
  await index.upsert({
    ...base,
    runId: 'run-2',
    machineId: 'reviewer',
    status: 'waiting',
    checkpointCount: 4,
  });
  await index.upsert({
    ...base,
    runId: 'run-3',
    machineId: 'agent',
    status: 'done',
    checkpointCount: 6,
  });
};

const startAgentRun = async (paths: ScopePaths): Promise<string> => {
  const fake = createFakeKitActors({ modelResponses: [{ text: 'Done!' }] });
  const out: string[] = [];
  const code = await new RunCommand().execute(
    {
      paths,
      presenter: new CliPresenter({ stdout: { write: (c) => out.push(c) }, json: true }),
      env: {},
      kitActors: fake.actors,
    },
    parseCliArgs(['run', 'agent', '--prompt', 'Hi', '--json']),
  );
  expect(code).toBe(0);
  return (JSON.parse(out.join('')) as { runId: string }).runId;
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('RunsCommand', () => {
  test('lists runs with status, machine, dir, and limit filters', async () => {
    const { paths, runCmd } = await createHarness();
    const customDir = join(paths.cwd, 'my-runs');
    await seedIndexRuns(customDir);

    const allRes = await runCmd(['runs', 'list', '--dir', customDir, '--json']);
    expect(allRes.code).toBe(0);
    expect(JSON.parse(allRes.stdout)).toMatchObject({ count: 3 });

    const active = await runCmd([
      'runs',
      'list',
      '--dir',
      customDir,
      '--status',
      'active',
      '--json',
    ]);
    expect(
      (JSON.parse(active.stdout) as { runs: { runId: string }[] }).runs.map((r) => r.runId),
    ).toEqual(['run-1']);

    const limited = await runCmd([
      'runs',
      'list',
      '--dir',
      customDir,
      '--machine',
      'agent',
      '--limit',
      '1',
      '--json',
    ]);
    expect(
      (JSON.parse(limited.stdout) as { runs: { runId: string }[] }).runs.map((r) => r.runId),
    ).toEqual(['run-1']);

    await expect(runCmd(['runs', 'list', '--status', 'bogus'])).rejects.toThrow(/Invalid status/);
  });

  test('inspects a durable run with effects summary, child runs, and handles missing runs', async () => {
    const { paths, runCmd } = await createHarness();
    const runId = await startAgentRun(paths);
    const backend = openFsBackend(paths.runsDir('project'));
    const index = new RunIndex({ filePath: backend.layout.indexFile() });
    await index.upsert({
      runId: 'child-run-1',
      machineId: 'helper',
      parentRunId: runId,
      status: 'done',
      createdAt: '2026-01-01T00:05:00.000Z',
      updatedAt: '2026-01-01T00:06:00.000Z',
      checkpointCount: 1,
    });
    await backend.saveEffects(runId, {
      version: 1,
      entries: {
        'fx-unsafe': {
          key: 'fx-unsafe',
          status: 'committed',
          recordedPolicy: 'unsafe',
          attempts: 1,
          partialOutput: '',
          output: { outcome: 'interrupted', ok: false },
          updatedAt: '2026-01-01T00:05:00.000Z',
        },
      },
      steps: {},
    });

    const inspected = await runCmd(['runs', 'inspect', runId, '--json']);
    expect(inspected.code).toBe(0);
    expect(JSON.parse(inspected.stdout)).toMatchObject({
      runId,
      status: 'waiting',
      effects: [
        expect.objectContaining({ effectKey: 'fx-unsafe', interruptionReason: 'interrupted' }),
      ],
      children: [expect.objectContaining({ runId: 'child-run-1' })],
    });

    const missing = await runCmd(['runs', 'inspect', 'no-such-run', '--json']);
    expect(missing.code).toBe(1);
    expect(JSON.parse(missing.stderr)).toEqual({ ok: false, error: 'Run "no-such-run" not found' });
  });

  test('reads and slices trace events, handles empty trace, and errors when run is absent', async () => {
    const { paths, runCmd } = await createHarness();
    const backend = openFsBackend(paths.runsDir('project'));
    const index = new RunIndex({ filePath: backend.layout.indexFile() });
    await index.upsert({
      runId: 'trace-run',
      machineId: 'agent',
      status: 'done',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:01:00.000Z',
      checkpointCount: 1,
    });

    const emptyTrace = await runCmd(['runs', 'trace', 'trace-run', '--json']);
    expect(JSON.parse(emptyTrace.stdout)).toEqual({ runId: 'trace-run', count: 0, events: [] });

    await mkdir(backend.layout.runDir('trace-run'), { recursive: true });
    await writeFile(
      backend.layout.traceFile('trace-run'),
      [
        JSON.stringify({ seq: 1 }),
        'not-json',
        JSON.stringify({ seq: 2 }),
        JSON.stringify({ seq: 3 }),
      ].join('\n'),
      'utf8',
    );

    const limited = await runCmd(['runs', 'trace', 'trace-run', '--limit', '2', '--json']);
    expect(JSON.parse(limited.stdout)).toEqual({
      runId: 'trace-run',
      count: 2,
      events: [{ seq: 2 }, { seq: 3 }],
    });

    const missing = await runCmd(['runs', 'trace', 'missing-run', '--json']);
    expect(missing.code).toBe(1);
    expect(JSON.parse(missing.stderr)).toEqual({ ok: false, error: 'Run "missing-run" not found' });
  });
});
