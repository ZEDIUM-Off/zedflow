import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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
  await mkdir(join(process.cwd(), 'packages/cli/.artifacts'), { recursive: true });
  const root = await mkdtemp(join(process.cwd(), 'packages/cli/.artifacts', 'zf-runs-cmd-'));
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
  const index = new RunIndex({ runsDir });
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

    const allRes = await runCmd(['runs', 'list', '--flat', '--dir', customDir, '--json']);
    expect(allRes.code).toBe(0);
    expect(JSON.parse(allRes.stdout)).toMatchObject({ count: 3 });

    const active = await runCmd([
      'runs',
      'list',
      '--dir',
      customDir,
      '--flat',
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
      '--flat',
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
    const index = new RunIndex({ runsDir: backend.layout.runsDir });
    await index.upsert({
      runId: 'child-run-1',
      machineId: 'helper',
      parentRunId: runId,
      status: 'done',
      createdAt: '2026-01-01T00:05:00.000Z',
      updatedAt: '2026-01-01T00:06:00.000Z',
      checkpointCount: 1,
    });
    await backend.appendEffectEvent(runId, {
      kind: 'entry',
      entry: {
        key: 'fx-unsafe',
        status: 'committed',
        recordedPolicy: 'unsafe',
        attempts: 1,
        partialOutput: '',
        output: { outcome: 'interrupted', ok: false },
        updatedAt: '2026-01-01T00:05:00.000Z',
      },
    });

    const inspected = await runCmd(['runs', 'inspect', runId, '--json']);
    expect(inspected.code).toBe(0);
    expect(JSON.parse(inspected.stdout)).toMatchObject({
      runId,
      status: 'waiting',
      effects: expect.arrayContaining([
        expect.objectContaining({ effectKey: 'fx-unsafe', interruptionReason: 'interrupted' }),
      ]) as unknown,
      children: [
        expect.objectContaining({
          run: expect.objectContaining({ runId: 'child-run-1' }) as unknown,
        }),
      ],
    });

    const missing = await runCmd(['runs', 'inspect', 'no-such-run', '--json']);
    expect(missing.code).toBe(1);
    expect(JSON.parse(missing.stderr)).toEqual({ ok: false, error: 'Run "no-such-run" not found' });
  });

  test('reads and slices trace events, handles empty trace, and errors when run is absent', async () => {
    const { paths, runCmd } = await createHarness();
    const backend = openFsBackend(paths.runsDir('project'));
    const index = new RunIndex({ runsDir: backend.layout.runsDir });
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

describe('RunsCommand tree mode', () => {
  test('lists a structured tree by default, switches to chronological flat JSON and limits roots', async () => {
    const { paths, runCmd } = await createHarness();
    const index = new RunIndex({ runsDir: paths.runsDir('project') });
    for (const [runId, parentRunId] of [
      ['root', undefined],
      ['child', 'root'],
      ['leaf', 'child'],
    ] as const) {
      await index.upsert({
        runId,
        machineId: runId,
        ...(parentRunId === undefined ? {} : { parentRunId, childActorId: runId }),
        status: 'done',
        checkpointCount: 2,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
        selfUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: 0.125 },
      });
    }
    const tree = await runCmd(['runs', 'list', '--limit', '1', '--json']);
    expect(tree.code).toBe(0);
    expect(JSON.parse(tree.stdout)).toMatchObject({
      count: 1,
      runs: [
        {
          run: { runId: 'root' },
          usage: { totalUsage: { totalTokens: 6 } },
          children: [{ run: { runId: 'child' }, children: [{ run: { runId: 'leaf' } }] }],
        },
      ],
    });
    const human = await runCmd(['runs', 'list']);
    expect(human.stdout).toContain('   └─ child');
    expect(human.stdout).toContain('      └─ leaf');
    const flat = await runCmd(['runs', 'list', '--flat', '--json']);
    expect(JSON.parse(flat.stdout)).toMatchObject({
      count: 3,
      runs: [{ runId: 'child' }, { runId: 'leaf' }, { runId: 'root' }],
    });
    const filtered = await runCmd(['runs', 'list', '--machine', 'child', '--json']);
    expect(JSON.parse(filtered.stdout)).toMatchObject({
      count: 1,
      runs: [{ run: { runId: 'child' }, children: [], usage: { totalUsage: { totalTokens: 4 } } }],
    });
  });
});
