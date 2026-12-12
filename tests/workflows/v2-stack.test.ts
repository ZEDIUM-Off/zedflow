import { createRecoveryTools, createRecordTool } from '../support/recovery-tools.ts';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DurableRunner, openFsBackend } from '@zf/durable';
import {
  bindKitActors,
  CodeArchive,
  createFakeKitActors,
  createKitActors,
  createKitEffectPolicyResolver,
  DirectToolExecutor,
  ScriptedModelCaller,
  type ScriptedModelStep,
  type ModelToolCall,
} from '@zf/kit';
import { agentMachine, agentPackage } from '@zf/machines/zf-agent';
import { type ZedflowTool } from '@zf/tools';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { setup, types, type SnapshotFrom } from 'xstate';
import { TsModuleLoader } from '@zf/cli';
import { Command } from '../../src/index.ts';
import { assertRunTree, assertStoredRuns } from '../support/v2-run-assertions.ts';

const runExec = promisify(execFile);
const tempDirs: string[] = [];
const usage = {
  inputTokens: 2,
  outputTokens: 3,
  totalTokens: 5,
  costUsd: 0.125,
  cacheRead: 0,
  cacheWrite: 0,
};

const makeWorkspace = async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts/zf-v2-e2e-'));
  tempDirs.push(root);
  const workspace = { cwd: join(root, 'repo'), globalDir: join(root, 'global') };
  await Promise.all(Object.values(workspace).map((dir) => mkdir(dir, { recursive: true })));
  return workspace;
};

const runCli = async (
  args: readonly string[],
  workspace: { readonly cwd: string; readonly globalDir: string },
  kitActors?: ReturnType<typeof createFakeKitActors>['actors'],
) => {
  const out: string[] = [];
  const err: string[] = [];
  const command = new Command({
    ...workspace,
    env: {},
    ...(kitActors ? { kitActors } : {}),
    stdout: { write: (chunk: string) => void out.push(chunk) },
    stderr: { write: (chunk: string) => void err.push(chunk) },
  });
  const code = await command.run(args);
  return { code, stdout: out.join(''), stderr: err.join('') };
};

const codeStep = (id: string, args: string | ModelToolCall['arguments']): ScriptedModelStep => ({
  toolCalls: [
    { id, name: 'codemode', arguments: typeof args === 'string' ? { source: args } : args },
  ],
  usage,
});

const openRecoverySession = async (
  runsDir: string,
  tools: readonly ZedflowTool[],
  responses: readonly ScriptedModelStep[],
) => {
  const modelCaller = new ScriptedModelCaller(responses);
  const actors = createKitActors({
    code: { archive: new CodeArchive(join(runsDir, '.code')) },
    modelCaller,
    toolExecutor: new DirectToolExecutor({ tools }),
  });
  const machine = bindKitActors(agentMachine.configure({ tools }), actors);
  const runner = await DurableRunner.open(openFsBackend(runsDir), {
    resolveEffectPolicy: createKitEffectPolicyResolver(tools),
  });
  return { runner, machine, modelCaller, actors };
};

const createParentWorkflow = (tools: readonly ZedflowTool[], controller: AbortController) => {
  const worker = agentMachine.configure({ tools, autoStop: true, maxTokens: 100, maxCostUsd: 1 });
  return setup({
    schemas: { context: types<{ snapshots: number; reply: string }>() },
    actors: { worker },
  }).createMachine({
    id: 'workflow',
    context: { snapshots: 0, reply: '' },
    initial: 'working',
    states: {
      working: {
        invoke: {
          id: 'researcher',
          src: 'worker',
          input: { prompt: 'Research' },
          syncSnapshot: true,
          onSnapshot: ({ context, event }, enq) => {
            if ((event.snapshot as SnapshotFrom<typeof worker>).context.toolCallsExecuted === 1) {
              enq(() => {
                setTimeout(() => controller.abort(), 10);
              });
            }
            return { context: { snapshots: context.snapshots + 1 } };
          },
          onDone: ({ output }) => ({ target: 'verifying', context: { reply: output.lastReply } }),
        },
      },
      verifying: {
        invoke: {
          id: 'reviewer',
          src: 'worker',
          input: { prompt: 'Verify' },
          onDone: { target: 'done' },
        },
      },
      done: { type: 'final' },
    },
  });
};

const registeredConfig = `import { defineZedflowConfig } from '@zf/config';
import { defineTool } from '@zf/tools';
import { agentMachine } from '@zf/machines/zf-agent';
import { setup } from 'xstate';
export const score = defineTool({ name: 'score', description: 'Score', replay: 'safe',
  run: (input: { value: number }): { total: number } => ({ total: input.value + 1 }) });
const child = agentMachine.configure({ tools: [score], autoStop: true });
const workflow = setup({ actors: { child } }).createMachine({ id: 'workflow', initial: 'open',
  states: { open: { invoke: { src: 'child', input: { prompt: 'Hello' }, onDone: { target: 'done' } } }, done: { type: 'final' } } });
export default defineZedflowConfig({ thinking: 'high', machines: { workflow } });`;

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('Zedflow v2 end-to-end stack workflows', () => {
  test('validates TS config, compiles tool schemas through the Node loader, and runs a registered workflow', async () => {
    const ws = await makeWorkspace();
    const file = join(ws.cwd, 'zedflow.config.ts');

    await writeFile(file, registeredConfig);
    const validated = await runCli(['config', 'validate', '--json'], ws);
    expect(validated).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(validated.stdout)).toEqual({ valid: true, issues: [] });
    const loaded = await new TsModuleLoader().loadModule(file);
    const score = loaded['score'] as ZedflowTool;
    expect(score.inputSchema).toMatchObject({
      properties: { value: { type: 'number' } },
      required: ['value'],
    });
    expect(score.outputSchema).toMatchObject({
      properties: { total: { type: 'number' } },
      required: ['total'],
    });
    expect(() => score.validateInput({ value: 'bad' })).toThrow();
    expect(() => score.format({ total: 'bad' })).toThrow();
    const fake = createFakeKitActors({
      modelResponses: [{ text: 'Registered child reply', usage }],
    });
    const run = await runCli(['run', 'workflow', '--json'], ws, fake.actors);
    expect(run).toMatchObject({ code: 0, stderr: '' });
    const { runId } = JSON.parse(run.stdout) as { runId: string };
    expect(
      JSON.parse((await runCli(['runs', 'inspect', runId, '--json'], ws)).stdout),
    ).toMatchObject({
      status: 'done',
      children: [{ run: { parentRunId: runId } }],
      totalUsage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.125 },
    });
    expect((await runCli(['machines', 'graph', 'workflow'], ws)).stdout).toContain('stateDiagram');
    expect((await runCli(['machines', 'simulate', 'workflow', '--json'], ws)).code).toBe(0);
    expect(await readFile(file, 'utf8')).toBe(registeredConfig);
    await writeFile(file, "export default { thinking: 'invalid' };");
    const invalid = await runCli(['config', 'validate', '--json'], ws);
    expect(invalid.code).toBe(1);
    expect(JSON.parse(invalid.stdout)).toMatchObject({ valid: false, issues: [{ file }] });
  });

  test('resumes configured child agents without duplicating committed effects and inspects independent run trees', async () => {
    const ws = await makeWorkspace();
    const runsDir = join(ws.cwd, '.zedflow', 'runs');
    const { record, stats } = createRecordTool();
    const controller = new AbortController();
    const parent = createParentWorkflow([record], controller);
    const first = await openRecoverySession(
      runsDir,
      [record],
      [
        codeStep('record-1', "return 'Recorded '+(await tools.record({value:7})).recorded"),
        () => new Promise(() => undefined),
      ],
    );
    const stopped = await first.runner.start({
      logic: bindKitActors(parent, first.actors),
      signal: controller.signal,
    });
    expect(stopped.status).toBe('stopped');
    expect(stats.committedCalls).toBe(1);
    expect(stopped.snapshot.context.snapshots).toBeGreaterThan(0);
    const saved = await first.runner.backend.load(stopped.runId);
    expect(saved?.checkpoint.snapshot).toMatchObject({
      children: { researcher: { src: 'worker', remote: true } },
    });
    const next = await openRecoverySession(
      runsDir,
      [record],
      [
        { text: 'Research complete', usage },
        { text: 'Verified', usage },
      ],
    );
    const resumed = await next.runner.resume(stopped.runId, bindKitActors(parent, next.actors));
    expect(resumed.status).toBe('done');
    expect(resumed.snapshot.context.reply).toBe('Research complete');
    expect(stats.committedCalls).toBe(1);
    expect(next.modelCaller.calls).toHaveLength(2);
    expect(
      next.modelCaller.calls[0]?.request.messages.find((message) => message.role === 'toolResult')
        ?.content,
    ).toContain('Recorded 7');
    await assertStoredRuns(runsDir, await next.runner.backend.list());
    await assertRunTree(stopped.runId, (args) => runCli(args, ws));
  });

  test('reopens the CLI workspace and reads its archived source and trace after resume', async () => {
    const ws = await makeWorkspace();
    const archive = () => new CodeArchive(join(ws.cwd, '.zedflow/runs/.code'));
    const fakes = createFakeKitActors({
      code: { archive: archive() },
      modelResponses: [codeStep('save', "store('n',21);return true"), { text: 'Saved' }],
    });
    const first = await runCli(['run', 'agent', '--prompt', 'Save', '--json'], ws, fakes.actors);
    expect(first.code, first.stderr).toBe(0);
    const { runId } = JSON.parse(first.stdout) as { runId: string };
    const source = "return Number(load('n'))*2";
    const next = createFakeKitActors({
      code: { archive: archive() },
      modelResponses: [
        codeStep('manifest', { action: 'read', file: '.zf/manifest.toon' }),
        codeStep('read', source),
        { text: 'Done' },
      ],
    });
    const resumed = await runCli(
      ['run', 'agent', '--resume', runId, '--prompt', 'Double', '--json'],
      ws,
      next.actors,
    );
    expect(resumed.code, resumed.stderr).toBe(0);
    expect(next.modelCaller.calls[1]?.request.messages.at(-1)?.content).toContain(
      'scripts/001-script.ts',
    );
    const code = await runCli(['runs', 'code', runId, '--json'], ws);
    expect(code.code, code.stderr).toBe(0);
    expect(JSON.parse(code.stdout)).toMatchObject({
      runId,
      files: { 'scripts/002-script.ts': source },
      trace: { toolCallId: 'read', text: '42', ok: true },
      store: { n: 21 },
    });
  });

  test('runs agent durably across turns and writes readable JSONL traces', async () => {
    const ws = await makeWorkspace();
    const fakes = createFakeKitActors({
      modelResponses: [{ text: 'First reply' }, { text: 'Second reply' }],
    });
    const first = await runCli(
      ['run', 'agent', '--prompt', 'Hello v2', '--json'],
      ws,
      fakes.actors,
    );
    expect(first.code).toBe(0);
    const payload = JSON.parse(first.stdout) as { runId: string };
    const resumed = await runCli(
      ['run', 'agent', '--resume', payload.runId, '--prompt', 'Follow up', '--json'],
      ws,
      fakes.actors,
    );
    expect(resumed.code).toBe(0);
    expect(JSON.parse(resumed.stdout)).toMatchObject({ lastReply: 'Second reply', turnCount: 2 });
    expect(fakes.modelCaller.calls).toHaveLength(2);
    const trace = await runCli(['runs', 'trace', payload.runId, '--limit', '5', '--json'], ws);
    expect(trace.code).toBe(0);
    expect((JSON.parse(trace.stdout) as { count: number }).count).toBeGreaterThan(0);
  });

  test('stores 0600 credentials without leaking secrets and resolves read-only config with provenance', async () => {
    const ws = await makeWorkspace();
    const login = await runCli(
      ['auth', 'login', 'openai', '--key', 'sk-secret-999', '--scope', 'global', '--json'],
      ws,
    );
    expect(login.code).toBe(0);
    expect((await stat(join(ws.globalDir, 'auth.json'))).mode & 0o777).toBe(0o600);
    const status = await runCli(['auth', 'status', '--json'], ws);
    expect(status.code).toBe(0);
    expect(status.stdout).not.toContain('sk-secret-999');
    await writeFile(join(ws.globalDir, 'zedflow.config.ts'), "export default { thinking: 'low' };");
    await writeFile(join(ws.cwd, 'zedflow.config.ts'), "export default { thinking: 'high' };");
    const get = await runCli(['config', 'get', 'thinking', '--json'], ws);
    expect(get.code).toBe(0);
    expect(JSON.parse(get.stdout)).toMatchObject({
      value: 'high',
      provenance: { scope: 'project' },
    });
    const inspect = await runCli(['config', 'inspect', '--set', 'thinking=medium', '--json'], ws);
    expect(inspect.code).toBe(0);
    expect(JSON.parse(inspect.stdout)).toMatchObject({ config: { thinking: 'medium' } });
    expect(await readFile(join(ws.cwd, 'zedflow.config.ts'), 'utf8')).toContain('high');
  });

  test('runs the real bin/zf.ts entrypoint via Node 24 and exposes only retained commands', async () => {
    const result = await runExec(process.execPath, ['packages/cli/bin/zf.ts', '--help'], {
      timeout: 15000,
    });
    expect(result.stdout).toContain('Usage: zf');
    for (const removed of ['packages', 'tools']) {
      expect(result.stdout).not.toMatch(new RegExp(`^  ${removed} `, 'm'));
    }
  });

  test('exports @zf/machines/zf-agent directly and graphs hierarchical states', async () => {
    expect(agentPackage.id).toBe('agent');
    const ws = await makeWorkspace();
    const graph = await runCli(['machines', 'graph', 'agent', '--format', 'mermaid'], ws);
    expect(graph.code).toBe(0);
    expect(graph.stdout).toContain('callingModel');
    expect(graph.stdout).toContain('executingTools');
  });

  test('blocks interrupted unsafe replay, preserves partial output, and deduplicates requestId', async () => {
    const ws = await makeWorkspace();
    const runsDir = join(ws.cwd, '.zedflow', 'runs');
    const { tools, stats, unsafeAbort } = createRecoveryTools();
    const s1 = await openRecoverySession(runsDir, tools, [
      codeStep('tc-u', "return await tools.deploy_step({env:'prod'})"),
    ]);
    const started = await s1.runner.start({ logic: s1.machine, requestId: 'req-start-1' });
    expect((await s1.runner.start({ logic: s1.machine, requestId: 'req-start-1' })).runId).toBe(
      started.runId,
    );
    expect(await s1.runner.backend.list()).toEqual([started.runId]);
    const crashed = await s1.runner.send(
      started.runId,
      s1.machine,
      { type: 'PROMPT', text: 'Deploy prod' },
      { requestId: 'req-unsafe', signal: unsafeAbort.signal },
    );
    expect(crashed.status).toBe('stopped');
    const s2 = await openRecoverySession(runsDir, tools, [
      { text: 'Recovered from interrupted deploy.' },
    ]);
    const resumed = await s2.runner.resume(started.runId, s2.machine);
    expect(stats.unsafeCalls).toBe(1);
    expect(resumed.snapshot.context.lastReply).toBe('Recovered from interrupted deploy.');
    const message = s2.modelCaller.calls[0]?.request.messages.find((m) => m.role === 'toolResult');
    expect(message?.content).toContain('interrupted');
    expect(message?.content).toContain('step 1 applied');
    const duplicate = await s2.runner.send(
      started.runId,
      s2.machine,
      { type: 'PROMPT', text: 'Deploy prod' },
      { requestId: 'req-unsafe' },
    );
    expect(duplicate.snapshot.context.turnCount).toBe(1);
    expect(s2.modelCaller.calls).toHaveLength(1);
  });

  test('retries safe tools while reusing first-write-wins memo without recomputing', async () => {
    const ws = await makeWorkspace();
    const runsDir = join(ws.cwd, '.zedflow', 'runs');
    const { tools, stats, safeAbort } = createRecoveryTools();
    const s1 = await openRecoverySession(runsDir, tools, [
      codeStep(
        'tc-s',
        `import {modelCall} from 'zf:kit';
        const answer=await modelCall({modelRef:'fake/a',request:{systemPrompt:'',messages:[],tools:[],provenance:[]}});
        return [answer.text,await tools.fetch_token({})];`,
      ),
      { text: 'Committed model result', usage },
    ]);
    const started = await s1.runner.start({ logic: s1.machine, requestId: 'req-safe-start' });
    const crashed = await s1.runner.send(
      started.runId,
      s1.machine,
      { type: 'PROMPT', text: 'Fetch token' },
      { requestId: 'req-safe', signal: safeAbort.signal },
    );
    expect(crashed.status).toBe('stopped');
    expect(stats).toMatchObject({ safeCalls: 1, memoCalls: 1 });
    const s2 = await openRecoverySession(runsDir, tools, [{ text: 'Token ready.' }]);
    const resumed = await s2.runner.resume(started.runId, s2.machine);
    expect(resumed.snapshot.context).toMatchObject({
      lastReply: 'Token ready.',
      modelCalls: 3,
      usage: { totalTokens: 25 },
    });
    expect(s2.modelCaller.calls).toHaveLength(1);
    expect(stats).toMatchObject({ safeCalls: 2, memoCalls: 1 });
    const content = s2.modelCaller.calls[0]?.request.messages.find(
      (m) => m.role === 'toolResult',
    )?.content;
    expect(content).toContain('Committed model result');
    expect(content).toContain('tok-1');
    expect(content).not.toContain('secret-marker');
  });
});
