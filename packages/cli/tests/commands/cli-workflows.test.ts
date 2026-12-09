import { access, readFile, readdir, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Command, type CommandOptions, type RunTreeNode } from '@zf/cli';
import { createFakeKitActors } from '@zf/kit';
import { afterEach, describe, expect, test } from 'vite-plus/test';

const tempRoots: string[] = [];

const createIsolatedEnv = async (
  extra: Partial<CommandOptions> = {},
): Promise<{
  readonly cwd: string;
  readonly globalDir: string;
  readonly invoke: (args: readonly string[]) => Promise<{
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
  }>;
}> => {
  await mkdir(join(process.cwd(), 'packages/cli/.artifacts'), { recursive: true });
  const root = await mkdtemp(join(process.cwd(), 'packages/cli/.artifacts', 'zf-cli-biz-'));
  tempRoots.push(root);
  const cwd = join(root, 'project');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });

  const invoke = async (args: readonly string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const cmd = new Command({
      cwd,
      globalDir,
      env: {},
      stdout: { write: (chunk) => out.push(chunk) },
      stderr: { write: (chunk) => err.push(chunk) },
      ...extra,
    });
    const code = await cmd.run(args);
    return { code, stdout: out.join(''), stderr: err.join('') };
  };
  return { cwd, globalDir, invoke };
};

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('zf CLI end-to-end workflows', () => {
  test('loads registered TS machines and validates layered config without writing files', async () => {
    const { cwd, globalDir, invoke } = await createIsolatedEnv();
    const file = join(cwd, 'zedflow.config.ts');
    const source = `import { createMachine } from 'xstate';
export default { thinking: 'high', machines: { demo: createMachine({ id: 'demo', initial: 'idle', states: { idle: {} } }) } };`;
    await writeFile(file, source);
    await writeFile(join(globalDir, 'zedflow.config.ts'), "export default { thinking: 'low' };");
    expect(JSON.parse((await invoke(['machines', 'list', '--json'])).stdout)).toMatchObject({
      machines: expect.arrayContaining([
        expect.objectContaining({ id: 'demo', scope: 'project' }),
      ]) as unknown,
    });
    expect(
      JSON.parse((await invoke(['machines', 'validate', 'demo', '--json'])).stdout),
    ).toMatchObject({ valid: true });
    expect((await invoke(['machines', 'graph', 'demo'])).stdout).toContain('idle');
    expect(
      JSON.parse((await invoke(['machines', 'simulate', 'demo', '--json'])).stdout),
    ).toMatchObject({ initial: 'idle' });
    expect(JSON.parse((await invoke(['config', 'validate', '--json'])).stdout)).toEqual({
      valid: true,
      issues: [],
    });
    expect(
      JSON.parse((await invoke(['config', 'get', 'thinking', '--json'])).stdout),
    ).toMatchObject({ value: 'high', provenance: { scope: 'project' } });
    expect(
      JSON.parse(
        (await invoke(['config', 'inspect', '--set', 'thinking=medium', '--json'])).stdout,
      ),
    ).toMatchObject({ config: { thinking: 'medium' } });
    expect(await readFile(file, 'utf8')).toBe(source);
    expect(await readdir(cwd)).toEqual(['zedflow.config.ts']);
    await writeFile(file, "export default { thinking: 'invalid' };");
    const invalid = await invoke(['config', 'validate', '--json']);
    expect(invalid.code).toBe(1);
    expect(JSON.parse(invalid.stdout)).toMatchObject({
      valid: false,
      issues: expect.arrayContaining([expect.objectContaining({ file })]) as unknown,
    });
  });

  test('runs direct-path parent and child StateMachines and exposes recursive trees with exact usage', async () => {
    const { cwd, invoke } = await createIsolatedEnv();
    await writeFile(
      join(cwd, 'flow.ts'),
      `import { createMachine, setup } from 'xstate';
const usage = { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.125 };
const leaf = createMachine({ id: 'leaf', context: { usage }, initial: 'done', states: { done: { type: 'final' } } });
const child = setup({ actors: { leaf } }).createMachine({ id: 'child', context: { usage }, initial: 'open', states: { open: { invoke: { id: 'leafActor', src: 'leaf', onDone: { target: 'done' } } }, done: { type: 'final' } } });
export default setup({ actors: { child } }).createMachine({ id: 'parent', context: { usage }, initial: 'open', states: { open: { invoke: { id: 'childActor', src: 'child', onDone: { target: 'done' } } }, done: { type: 'final' } } });`,
    );
    const started = await invoke(['run', './flow.ts', '--json']);
    expect(started.code).toBe(0);
    const { runId } = JSON.parse(started.stdout) as { runId: string };
    const tree = JSON.parse((await invoke(['runs', 'list', '--json'])).stdout) as {
      runs: RunTreeNode[];
    };
    expect(tree.runs).toHaveLength(1);
    expect(tree.runs[0]).toMatchObject({
      run: { runId, status: 'done' },
      children: [
        { run: { childActorId: 'childActor' }, children: [{ run: { childActorId: 'leafActor' } }] },
      ],
    });
    const flat = JSON.parse((await invoke(['runs', 'list', '--flat', '--json'])).stdout) as {
      runs: { runId: string }[];
    };
    expect(flat.runs).toHaveLength(3);
    expect(flat.runs.map((run) => run.runId)).toContain(runId);
    const human = await invoke(['runs', 'list']);
    expect(human.stdout).toContain('└─');
    expect(human.stdout).toContain('childActorId=leafActor');
    expect((await invoke(['runs', 'list', '--flat'])).stdout).not.toContain('└─');
    const inspected: unknown = JSON.parse(
      (await invoke(['runs', 'inspect', runId, '--json'])).stdout,
    );
    expect(inspected).toMatchObject({
      selfUsage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.125 },
      childrenUsage: { inputTokens: 4, outputTokens: 6, totalTokens: 10, costUsd: 0.25 },
      totalUsage: { inputTokens: 6, outputTokens: 9, totalTokens: 15, costUsd: 0.375 },
      children: tree.runs[0]?.children,
    });
    const details = await invoke(['runs', 'inspect', runId]);
    expect(details.stdout).toContain('selfUsage:');
    expect(details.stdout).toContain('childrenUsage:');
    expect(details.stdout).toContain('totalUsage:');
    expect(details.stdout).toContain('childActorId=leafActor');
  });

  test('manages auth login, status without leaking raw key, and logout', async () => {
    const { invoke } = await createIsolatedEnv();
    const secret = 'sk-auth-workflow-secret-xyz';

    const login = await invoke(['auth', 'login', 'openai', '--key', secret, '--json']);
    expect(login.code).toBe(0);
    expect(login.stdout).not.toContain(secret);

    const status = await invoke(['auth', 'status', '--json']);
    expect(status.code).toBe(0);
    expect(status.stdout).not.toContain(secret);
    expect(JSON.parse(status.stdout)).toMatchObject({
      providers: [{ provider: 'openai', type: 'api_key', scope: 'global' }],
    });

    const logout = await invoke(['auth', 'logout', 'openai', '--json']);
    expect(logout.code).toBe(0);
    expect(JSON.parse(logout.stdout)).toMatchObject({
      ok: true,
      provider: 'openai',
      removed: true,
    });
  });

  test('lists and checks custom models from models.json ', async () => {
    const { cwd, invoke } = await createIsolatedEnv({ env: { LABS_API_KEY: 'sk-labs-key' } });
    await mkdir(join(cwd, '.zedflow'), { recursive: true });
    await writeFile(
      join(cwd, '.zedflow', 'models.json'),
      JSON.stringify({
        providers: {
          labs: {
            baseUrl: 'https://labs.example.invalid/v1',
            api: 'openai-completions',
            models: [{ id: 'labs-1', name: 'Labs 1', reasoning: true }],
          },
        },
      }),
      'utf8',
    );

    const modelsList = await invoke(['models', 'list', '--provider', 'labs', '--json']);
    expect(modelsList.code).toBe(0);
    expect(JSON.parse(modelsList.stdout)).toMatchObject({
      models: [{ ref: 'labs/labs-1', provider: 'labs', id: 'labs-1' }],
    });

    const modelsCheck = await invoke(['models', 'check', 'labs/labs-1', '--json']);
    expect(modelsCheck.code).toBe(0);
    expect(modelsCheck.stdout).not.toContain('sk-labs-key');
    expect(JSON.parse(modelsCheck.stdout)).toMatchObject({
      ref: 'labs/labs-1',
      authenticated: true,
      authScope: 'env',
    });
  });

  test('runs built-in agent durably and resumes from checkpoint', async () => {
    const fake = createFakeKitActors({
      modelResponses: [{ text: 'Hello from durable turn 1' }, { text: 'Resumed turn 2' }],
    });
    const { invoke } = await createIsolatedEnv({ kitActors: fake.actors });

    const run1 = await invoke(['run', 'agent', '--prompt', 'Hello', '--json']);
    expect(run1.code).toBe(0);
    const data1 = JSON.parse(run1.stdout) as {
      runId: string;
      status: string;
      durable: boolean;
      lastReply: string;
      turnCount: number;
      traceFile: string;
    };
    expect(data1).toMatchObject({
      durable: true,
      status: 'waiting',
      lastReply: 'Hello from durable turn 1',
      turnCount: 1,
    });
    await expect(access(data1.traceFile)).resolves.toBeUndefined();

    const resumed = await invoke([
      'run',
      'agent',
      '--resume',
      data1.runId,
      '--prompt',
      'Continue',
      '--json',
    ]);
    expect(resumed.code).toBe(0);
    expect(JSON.parse(resumed.stdout)).toMatchObject({
      runId: data1.runId,
      lastReply: 'Resumed turn 2',
      turnCount: 2,
    });
  });

  test('lists, inspects, and reads traces for durable runs via zf runs', async () => {
    const fake = createFakeKitActors({ modelResponses: [{ text: 'Traceable reply' }] });
    const { invoke } = await createIsolatedEnv({ kitActors: fake.actors });

    const started = await invoke(['run', 'agent', '--prompt', 'Inspect me', '--json']);
    expect(started.code).toBe(0);
    const { runId } = JSON.parse(started.stdout) as { runId: string };

    const runsList = await invoke(['runs', 'list', '--json']);
    expect(runsList.code).toBe(0);
    expect(JSON.parse(runsList.stdout)).toMatchObject({
      runs: [{ run: { runId, status: 'waiting' } }],
    });

    const runsInspect = await invoke(['runs', 'inspect', runId, '--json']);
    expect(runsInspect.code).toBe(0);
    expect(JSON.parse(runsInspect.stdout)).toMatchObject({ runId, status: 'waiting' });

    const runsTrace = await invoke(['runs', 'trace', runId, '--limit', '5', '--json']);
    expect(runsTrace.code).toBe(0);
    const tracePayload = JSON.parse(runsTrace.stdout) as { runId: string; count: number };
    expect(tracePayload.runId).toBe(runId);
    expect(tracePayload.count).toBeGreaterThan(0);
  });

  test('runs built-in agent in --ephemeral mode without writing run files', async () => {
    const fake = createFakeKitActors({ modelResponses: [{ text: 'Ephemeral turn' }] });
    const { cwd, invoke } = await createIsolatedEnv({ kitActors: fake.actors });

    const ephemeralDir = join(cwd, 'ephemeral-check');
    const ephemeral = await invoke([
      'run',
      'agent',
      '--prompt',
      'One-off',
      '--ephemeral',
      '--dir',
      ephemeralDir,
      '--json',
    ]);
    expect(ephemeral.code).toBe(0);
    expect(JSON.parse(ephemeral.stdout)).toMatchObject({
      durable: false,
      lastReply: 'Ephemeral turn',
    });
    await expect(access(ephemeralDir)).rejects.toThrow();
  });

  test('graphs built-in agent with callingModel and executingTools and lists single builtin', async () => {
    const { invoke } = await createIsolatedEnv();
    const listed = await invoke(['machines', 'list', '--json']);
    expect(listed.code).toBe(0);
    const listPayload = JSON.parse(listed.stdout) as { machines: { id: string; scope: string }[] };
    expect(listPayload.machines.filter((m) => m.scope === 'builtin').map((m) => m.id)).toEqual([
      'agent',
    ]);

    const graph = await invoke(['machines', 'graph', 'agent', '--format', 'mermaid']);
    expect(graph.code).toBe(0);
    expect(graph.stdout).toContain('callingModel');
    expect(graph.stdout).toContain('executingTools');
  });

  test('deduplicates zf run agent retries when --request-id is repeated', async () => {
    const fake = createFakeKitActors({
      modelResponses: [{ text: 'First idempotent reply' }, { text: 'Should not be consumed' }],
    });
    const { invoke } = await createIsolatedEnv({ kitActors: fake.actors });
    const args = ['run', 'agent', '--prompt', 'Hello once', '--request-id', 'cli-req-1', '--json'];

    const first = await invoke(args);
    expect(first.code).toBe(0);
    const firstData = JSON.parse(first.stdout) as {
      runId: string;
      lastReply: string;
      turnCount: number;
    };

    const duplicate = await invoke(args);
    expect(duplicate.code).toBe(0);
    expect(JSON.parse(duplicate.stdout)).toMatchObject({
      runId: firstData.runId,
      lastReply: 'First idempotent reply',
      turnCount: 1,
    });
    expect(fake.modelCaller.calls).toHaveLength(1);
  });
});
