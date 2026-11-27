import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DurableRunner, openFsBackend } from '@zf/durable';
import {
  createFakeKitActors,
  createKitActors,
  createKitEffectPolicyResolver,
  RegistryToolExecutor,
  ScriptedModelCaller,
  type ScriptedModelResponse,
} from '@zf/kit';
import { agentPackage, createAgentMachine } from '@zf/machines/zf-agent';
import { defineTool, ToolRegistry, TraceReader } from '@zf/tools';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { Command } from '../../src/index.ts';

const runExec = promisify(execFile);
const tempDirs: string[] = [];

const makeWorkspace = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-v2-e2e-'));
  tempDirs.push(root);
  return { cwd: join(root, 'repo'), globalDir: join(root, 'global') };
};

const runCli = async (
  args: readonly string[],
  workspace: { readonly cwd: string; readonly globalDir: string },
  kitActors?: ReturnType<typeof createFakeKitActors>['actors'],
) => {
  const out: string[] = [];
  const err: string[] = [];
  const command = new Command({
    cwd: workspace.cwd,
    globalDir: workspace.globalDir,
    env: {},
    ...(kitActors ? { kitActors } : {}),
    stdout: { write: (chunk: string) => void out.push(chunk) },
    stderr: { write: (chunk: string) => void err.push(chunk) },
  });
  const code = await command.run(args);
  return { code, stdout: out.join(''), stderr: err.join('') };
};

const createRecoveryTools = () => {
  const stats = { unsafeCalls: 0, safeCalls: 0, memoCalls: 0 };
  const unsafeAbort = new AbortController();
  const safeAbort = new AbortController();
  const deployStep = defineTool({
    name: 'deploy_step',
    description: 'Unsafe side-effecting deploy step',
    replay: 'unsafe',
    schema: z.object({ env: z.string() }),
    run: async (_input, api) => {
      stats.unsafeCalls += 1;
      api.output('step 1 applied\n');
      setTimeout(() => unsafeAbort.abort(), 15);
      return new Promise<string>(() => undefined);
    },
  });
  const fetchToken = defineTool({
    name: 'fetch_token',
    description: 'Safe idempotent token fetch',
    replay: 'safe',
    schema: z.object({}),
    run: async (_input, api) => {
      stats.safeCalls += 1;
      const token = await api.memo('nonce', () => {
        stats.memoCalls += 1;
        return `tok-${String(stats.memoCalls)}`;
      });
      if (stats.safeCalls === 1) {
        setTimeout(() => safeAbort.abort(), 15);
        return new Promise<{ readonly token: string }>(() => undefined);
      }
      return { token };
    },
  });
  const registry = new ToolRegistry();
  registry.registerMany([deployStep, fetchToken], 'project');
  return { registry, stats, unsafeAbort, safeAbort };
};

const openRecoverySession = async (
  runsDir: string,
  registry: ToolRegistry,
  responses: readonly ScriptedModelResponse[],
) => {
  const modelCaller = new ScriptedModelCaller(responses);
  const actors = createKitActors({
    modelCaller,
    toolExecutor: new RegistryToolExecutor({ registry }),
  });
  const machine = createAgentMachine(actors);
  const runner = await DurableRunner.open(openFsBackend(runsDir), {
    resolveEffectPolicy: createKitEffectPolicyResolver(registry),
  });
  return { runner, machine, modelCaller };
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('Zedflow v2 end-to-end stack workflows', () => {
  test('scaffolds a project machine, validates it, renders Mermaid graph, and simulates it', async () => {
    const ws = await makeWorkspace();
    const init = await runCli(['machines', 'init', 'triage-flow', '--json'], ws);
    expect(init.code).toBe(0);
    const validate = await runCli(['machines', 'validate', 'triage-flow', '--json'], ws);
    expect(validate.code).toBe(0);
    expect(JSON.parse(validate.stdout)).toMatchObject({ id: 'triage-flow', valid: true });
    const graph = await runCli(['machines', 'graph', 'triage-flow', '--format', 'mermaid'], ws);
    expect(graph.code).toBe(0);
    expect(graph.stdout).toContain('stateDiagram');
    const sim = await runCli(
      ['machines', 'simulate', 'triage-flow', '--event', '{"type":"NEXT"}', '--json'],
      ws,
    );
    expect(sim.code).toBe(0);
    const parsedSim = JSON.parse(sim.stdout) as { readonly steps: readonly unknown[] };
    expect(parsedSim.steps.length).toBeGreaterThanOrEqual(1);
  });

  test('runs agent durably on disk, resumes across turns, and writes readable JSONL traces', async () => {
    const ws = await makeWorkspace();
    const fakes = createFakeKitActors({
      modelResponses: [
        { text: 'First reply', toolCalls: [] },
        { text: 'Second reply', toolCalls: [] },
      ],
    });
    const first = await runCli(
      ['run', 'agent', '--model', 'openai/gpt-5', '--prompt', 'Hello v2', '--trace', '--json'],
      ws,
      fakes.actors,
    );
    expect(first.code).toBe(0);
    const firstPayload = JSON.parse(first.stdout) as { readonly runId: string };
    expect(firstPayload.runId).toBeTruthy();
    const resumed = await runCli(
      [
        'run',
        'agent',
        '--resume',
        firstPayload.runId,
        '--model',
        'openai/gpt-5',
        '--event',
        '{"type":"PROMPT","text":"Follow up"}',
        '--json',
      ],
      ws,
      fakes.actors,
    );
    expect(resumed.code).toBe(0);
    const traceFile = join(ws.cwd, '.zedflow', 'runs', firstPayload.runId, 'trace.jsonl');
    const page = await new TraceReader(traceFile).readPage({ offset: 0, limit: 50 });
    expect(page.entries.length).toBeGreaterThan(0);
  });

  test('stores 0600 credentials without leaking secrets and resolves config with provenance', async () => {
    const ws = await makeWorkspace();
    const login = await runCli(
      ['auth', 'login', 'openai', '--key', 'sk-secret-999', '--scope', 'global', '--json'],
      ws,
    );
    expect(login.code).toBe(0);
    const authStat = await stat(join(ws.globalDir, 'auth.json'));
    expect(authStat.mode & 0o777).toBe(0o600);
    const status = await runCli(['auth', 'status', '--json'], ws);
    expect(status.code).toBe(0);
    expect(status.stdout).not.toContain('sk-secret-999');
    const set = await runCli(
      ['config', 'set', 'thinking=high', '--scope', 'project', '--json'],
      ws,
    );
    expect(set.code).toBe(0);
    const inspect = await runCli(['config', 'inspect', '--json'], ws);
    expect(inspect.code).toBe(0);
    expect(inspect.stdout).toContain('high');
  });

  test('runs the real bin/zf.ts entrypoint via Node 24', async () => {
    const result = await runExec(process.execPath, ['packages/cli/bin/zf.ts', '--help'], {
      timeout: 15000,
    });
    expect(result.stdout).toContain('Usage: zf');
  });

  test('exports @zf/machines/zf-agent directly and graphs agent hierarchical states', async () => {
    expect(agentPackage.id).toBe('agent');
    const ws = await makeWorkspace();
    const graph = await runCli(['machines', 'graph', 'agent', '--format', 'mermaid'], ws);
    expect(graph.code).toBe(0);
    expect(graph.stdout).toContain('stateDiagram-v2');
    expect(graph.stdout).toContain('callingModel');
    expect(graph.stdout).toContain('executingTools');
  });

  test('blocks replay of interrupted unsafe tool on resume, preserves partial output, and deduplicates requestId', async () => {
    const ws = await makeWorkspace();
    const runsDir = join(ws.cwd, '.zedflow', 'runs');
    const { registry, stats, unsafeAbort } = createRecoveryTools();
    const input = {
      model: { provider: 'fake', id: 'scripted' },
      tools: ['deploy_step', 'fetch_token'],
    };

    const s1 = await openRecoverySession(runsDir, registry, [
      { text: '', toolCalls: [{ id: 'tc-u', name: 'deploy_step', arguments: { env: 'prod' } }] },
    ]);
    const started = await s1.runner.start({ logic: s1.machine, input, requestId: 'req-start-1' });
    const dupStart = await s1.runner.start({ logic: s1.machine, input, requestId: 'req-start-1' });
    expect(dupStart.runId).toBe(started.runId);
    expect(await s1.runner.backend.list()).toEqual([started.runId]);

    const crashedUnsafe = await s1.runner.send(
      started.runId,
      s1.machine,
      { type: 'PROMPT', text: 'Deploy prod' },
      { requestId: 'req-unsafe', signal: unsafeAbort.signal },
    );
    expect(crashedUnsafe.status).toBe('stopped');
    expect(stats.unsafeCalls).toBe(1);

    const s2 = await openRecoverySession(runsDir, registry, [
      { text: 'Recovered from interrupted deploy.' },
    ]);
    const resumedUnsafe = await s2.runner.resume(started.runId, s2.machine);
    expect(stats.unsafeCalls).toBe(1);
    expect(resumedUnsafe.snapshot.context.lastReply).toBe('Recovered from interrupted deploy.');
    const unsafeMsg = s2.modelCaller.calls[0]?.request.messages.find(
      (m) => m.role === 'toolResult',
    );
    expect(unsafeMsg?.content).toContain('interrupted');
    expect(unsafeMsg?.content).toContain('step 1 applied');

    const dupSend = await s2.runner.send(
      started.runId,
      s2.machine,
      { type: 'PROMPT', text: 'Deploy prod' },
      { requestId: 'req-unsafe' },
    );
    expect(dupSend.snapshot.context.turnCount).toBe(1);
    expect(s2.modelCaller.calls).toHaveLength(1);
  });

  test('retries safe tool on resume while reusing first-write-wins memo without recomputing', async () => {
    const ws = await makeWorkspace();
    const runsDir = join(ws.cwd, '.zedflow', 'runs');
    const { registry, stats, safeAbort } = createRecoveryTools();
    const s1 = await openRecoverySession(runsDir, registry, [
      { text: '', toolCalls: [{ id: 'tc-s', name: 'fetch_token', arguments: {} }] },
    ]);
    const started = await s1.runner.start({
      logic: s1.machine,
      input: { model: { provider: 'fake', id: 'scripted' }, tools: ['fetch_token'] },
      requestId: 'req-safe-start',
    });
    const crashedSafe = await s1.runner.send(
      started.runId,
      s1.machine,
      { type: 'PROMPT', text: 'Fetch token' },
      { requestId: 'req-safe', signal: safeAbort.signal },
    );
    expect(crashedSafe.status).toBe('stopped');
    expect(stats).toMatchObject({ safeCalls: 1, memoCalls: 1 });

    const s2 = await openRecoverySession(runsDir, registry, [{ text: 'Token ready.' }]);
    const resumedSafe = await s2.runner.resume(started.runId, s2.machine);
    expect(stats).toMatchObject({ safeCalls: 2, memoCalls: 1 });
    expect(resumedSafe.snapshot.context.lastReply).toBe('Token ready.');
    const toolMsg = s2.modelCaller.calls[0]?.request.messages.find((m) => m.role === 'toolResult');
    expect(toolMsg?.content).toContain('tok-1');
  });
});
