import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command, type CommandOptions, type GitRunner, type PnpmRunner } from '@zf/cli';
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
  const root = await mkdtemp(join(tmpdir(), 'zf-cli-biz-'));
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
  test('scaffolds, lists, inspects, validates, graphs, and simulates a project machine', async () => {
    const { invoke } = await createIsolatedEnv();

    const initialList = await invoke(['machines', 'list', '--json']);
    expect(initialList.code).toBe(0);
    const builtins = JSON.parse(initialList.stdout) as { machines: { id: string }[] };
    expect(builtins.machines.map((m) => m.id)).toContain('agent');

    const init = await invoke(['machines', 'init', 'my-flow', '--json']);
    expect(init.code).toBe(0);

    const info = await invoke(['machines', 'info', 'my-flow', '--json']);
    expect(info.code).toBe(0);
    expect(JSON.parse(info.stdout)).toMatchObject({ id: 'my-flow', scope: 'project' });

    const validate = await invoke(['machines', 'validate', 'my-flow', '--json']);
    expect(validate.code).toBe(0);
    expect(JSON.parse(validate.stdout)).toMatchObject({ id: 'my-flow', valid: true });

    const graph = await invoke(['machines', 'graph', 'my-flow', '--format', 'mermaid']);
    expect(graph.code).toBe(0);
    expect(graph.stdout).toContain('stateDiagram-v2');
    expect(graph.stdout).toContain('generating');

    const simulate = await invoke(['machines', 'simulate', 'my-flow', '--json']);
    expect(simulate.code).toBe(0);
    expect(JSON.parse(simulate.stdout)).toMatchObject({ id: 'my-flow', initial: 'generating' });
  });

  test('manages layered config set/get/inspect with provenance and secret redaction', async () => {
    const { invoke } = await createIsolatedEnv();

    expect((await invoke(['config', 'set', 'thinking=low', '--scope', 'global'])).code).toBe(0);
    expect((await invoke(['config', 'set', 'thinking=high', '--scope', 'project'])).code).toBe(0);
    expect(
      (await invoke(['config', 'set', 'apiKey=sk-top-secret-123', '--scope', 'project'])).code,
    ).toBe(0);

    const got = await invoke(['config', 'get', 'thinking', '--json']);
    expect(got.code).toBe(0);
    expect(JSON.parse(got.stdout)).toMatchObject({
      key: 'thinking',
      value: 'high',
      provenance: { level: 'project-settings', scope: 'project' },
    });

    const inspected = await invoke(['config', 'inspect', '--set', 'thinking=medium', '--json']);
    expect(inspected.code).toBe(0);
    expect(inspected.stdout).not.toContain('sk-top-secret-123');
    expect(JSON.parse(inspected.stdout)).toMatchObject({
      config: { thinking: 'medium', apiKey: '[REDACTED]' },
      provenance: { thinking: { level: 'cli-override', scope: 'cli' } },
    });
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

  test('lists and checks custom models from models.json and lists tools', async () => {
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

    const toolsList = await invoke(['tools', 'list', '--json']);
    expect(toolsList.code).toBe(0);
    const toolsData = JSON.parse(toolsList.stdout) as { tools: { name: string }[] };
    expect(toolsData.tools.map((tool) => tool.name)).toContain('read');
  });

  const writeDemoMachinePackage = async (
    dir: string,
    id: string,
    version: string,
  ): Promise<void> => {
    await mkdir(join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: id, version }), 'utf8');
    await writeFile(
      join(dir, 'machine.zf.json'),
      JSON.stringify({ id, version, entry: './src/index.ts' }),
      'utf8',
    );
    await writeFile(join(dir, 'src', 'index.ts'), 'export default {};\n', 'utf8');
  };

  const createPackageRunners = () => {
    const pnpmCalls: { args: readonly string[]; cwd: string }[] = [];
    const gitCalls: { args: readonly string[]; cwd: string }[] = [];
    const pnpmRunner: PnpmRunner = {
      run: async (args, dir) => {
        pnpmCalls.push({ args, cwd: dir });
        if (args[0] === 'add' && args[1] === '@acme/machine-demo') {
          await writeDemoMachinePackage(
            join(dir, 'node_modules', '@acme', 'machine-demo'),
            'acme-demo',
            '1.0.0',
          );
        }
        return { exitCode: 0, stdout: 'ok', stderr: '' };
      },
    };
    const gitRunner: GitRunner = {
      run: async (args, dir) => {
        gitCalls.push({ args, cwd: dir });
        if (args[0] === 'clone' && args[2] !== undefined) {
          await writeDemoMachinePackage(args[2], 'gh-flow', '0.2.0');
        }
        return { exitCode: 0, stdout: 'cloned', stderr: '' };
      },
    };
    return { pnpmCalls, gitCalls, pnpmRunner, gitRunner };
  };

  test('installs npm and git packages in isolated .zedflow layout and discovers their machines', async () => {
    const { pnpmCalls, gitCalls, pnpmRunner, gitRunner } = createPackageRunners();
    const { cwd, invoke } = await createIsolatedEnv({ pnpmRunner, gitRunner });

    expect(
      (await invoke(['packages', 'install', 'npm:@acme/machine-demo', '--local', '--json'])).code,
    ).toBe(0);
    expect(
      (await invoke(['packages', 'install', 'github.com/acme/gh-flow@v0.2.0', '--local', '--json']))
        .code,
    ).toBe(0);

    const listed = await invoke(['packages', 'list', '--json']);
    expect(listed.code).toBe(0);
    expect(JSON.parse(listed.stdout)).toMatchObject({
      packages: [
        {
          type: 'npm',
          name: '@acme/machine-demo',
          scope: 'project',
          category: 'machines',
          machinesCount: 1,
        },
        {
          type: 'git',
          host: 'github.com',
          maintainer: 'acme',
          repo: 'gh-flow',
          ref: 'v0.2.0',
          scope: 'project',
          category: 'machines',
          machinesCount: 1,
        },
      ],
    });

    const machines = await invoke(['machines', 'list', '--json']);
    expect(machines.code).toBe(0);
    const ids = (JSON.parse(machines.stdout) as { machines: { id: string }[] }).machines.map(
      (m) => m.id,
    );
    expect(ids).toEqual(expect.arrayContaining(['acme-demo', 'gh-flow']));

    expect(
      (await invoke(['packages', 'remove', 'npm:@acme/machine-demo', '--local', '--json'])).code,
    ).toBe(0);
    expect(pnpmCalls[0]?.cwd).toBe(join(cwd, '.zedflow', 'machines', 'npm'));
    expect(gitCalls[0]?.args[0]).toBe('clone');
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
    expect(JSON.parse(runsList.stdout)).toMatchObject({ runs: [{ runId, status: 'waiting' }] });

    const runsInspect = await invoke(['runs', 'inspect', runId, '--json']);
    expect(runsInspect.code).toBe(0);
    expect(JSON.parse(runsInspect.stdout)).toMatchObject({ runId, status: 'waiting' });

    const runsTrace = await invoke(['runs', 'trace', runId, '--limit', '5', '--json']);
    expect(runsTrace.code).toBe(0);
    const tracePayload = JSON.parse(runsTrace.stdout) as { runId: string; count: number };
    expect(tracePayload.runId).toBe(runId);
    expect(tracePayload.count).toBeGreaterThan(0);
  });

  test('supports per-machine config overrides and named profile / machine auth', async () => {
    const { invoke } = await createIsolatedEnv();
    expect(
      (await invoke(['config', 'set', 'thinking=high', '--machine', 'agent', '--json'])).code,
    ).toBe(0);
    const got = await invoke(['config', 'get', 'thinking', '--machine', 'agent', '--json']);
    expect(got.code).toBe(0);
    expect(JSON.parse(got.stdout)).toMatchObject({ key: 'thinking', value: 'high' });

    expect(
      (
        await invoke([
          'auth',
          'login',
          'anthropic',
          '--profile',
          'work',
          '--key',
          'sk-work-profile-secret',
          '--json',
        ])
      ).code,
    ).toBe(0);
    expect(
      (await invoke(['config', 'set', 'authProfile=work', '--machine', 'agent', '--json'])).code,
    ).toBe(0);

    const status = await invoke(['auth', 'status', '--machine', 'agent', '--json']);
    expect(status.code).toBe(0);
    expect(status.stdout).not.toContain('sk-work-profile-secret');
    expect(JSON.parse(status.stdout)).toMatchObject({
      machineId: 'agent',
      effective: [{ provider: 'anthropic', key: 'anthropic@work', profile: 'work' }],
    });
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
