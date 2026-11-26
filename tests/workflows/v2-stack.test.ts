import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createFakeKitActors } from '@zf/kit';
import { TraceReader } from '@zf/tools';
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
});
