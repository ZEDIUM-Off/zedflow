import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command, type CommandOptions, type PnpmRunner } from '@zf/cli';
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

  test('delegates packages add, list, and remove to injectable pnpmRunner', async () => {
    const invocations: { args: readonly string[]; cwd: string }[] = [];
    const pnpmRunner: PnpmRunner = {
      run: async (args, dir) => {
        invocations.push({ args, cwd: dir });
        const stdout =
          args[0] === 'list' ? JSON.stringify([{ name: 'proj', dependencies: {} }]) : 'ok';
        return { exitCode: 0, stdout, stderr: '' };
      },
    };
    const { cwd, invoke } = await createIsolatedEnv({ pnpmRunner });

    expect((await invoke(['packages', 'add', '@acme/machine-demo', '--json'])).code).toBe(0);
    expect((await invoke(['packages', 'list', '--json'])).code).toBe(0);
    expect((await invoke(['packages', 'remove', '@acme/machine-demo', '--json'])).code).toBe(0);

    expect(invocations).toEqual([
      { args: ['add', '@acme/machine-demo'], cwd },
      { args: ['list', '--depth=0', '--json'], cwd },
      { args: ['remove', '@acme/machine-demo'], cwd },
    ]);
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
