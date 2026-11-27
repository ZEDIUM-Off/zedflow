import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigValidationError } from '@zf/config';
import {
  CodeModeHost,
  createAllTools,
  createBuiltinToolSet,
  createTraceTools,
  defineTool,
  getBuiltinToolReplayPolicy,
  getToolReplayPolicy,
  toCodemodeTool,
  type ToolExecutionHooks,
  type ToolMemoFn,
  type ToolReplayPolicy,
  ToolRegistry,
} from '@zf/tools';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';

const tempDirs: string[] = [];
const hosts: CodeModeHost[] = [];

const makeWorkspace = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-tools-business-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const createMapMemo = (store: Map<string, unknown>): ToolMemoFn => {
  return async <T>(key: string, valueOrFn: T | (() => Promise<T> | T)) => {
    if (store.has(key)) {
      return store.get(key) as T;
    }
    const computed =
      typeof valueOrFn === 'function' ? await (valueOrFn as () => Promise<T> | T)() : valueOrFn;
    store.set(key, computed);
    return computed;
  };
};

describe('@zf/tools end-to-end surface', () => {
  test('executes Pi coding and read-only tools against a real workspace directory', async () => {
    const cwd = await makeWorkspace();
    const codingTools = createBuiltinToolSet(cwd, 'coding');
    const writeTool = codingTools.find((tool) => tool.name === 'write');
    const readTool = createBuiltinToolSet(cwd, 'readonly').find((tool) => tool.name === 'read');
    expect(writeTool).toBeDefined();
    expect(readTool).toBeDefined();
    if (writeTool === undefined || readTool === undefined) {
      return;
    }
    await writeTool.execute('biz-write-1', { path: 'notes.txt', content: 'zedflow v2\n' });
    expect(await readFile(join(cwd, 'notes.txt'), 'utf8')).toBe('zedflow v2\n');

    const readResult = await readTool.execute('biz-read-1', { path: 'notes.txt' });
    const textBlock = readResult.content[0];
    expect(textBlock?.type).toBe('text');
    if (textBlock?.type === 'text') {
      expect(textBlock.text).toContain('zedflow v2');
    }
  });

  test('assembles layered ToolRegistry, enforces policy modifiers, and validates custom Zod tools', async () => {
    const cwd = await makeWorkspace();
    const myTool = defineTool({
      name: 'myTool',
      description: 'Computes bounded greeting',
      schema: z.object({ who: z.string().min(1) }).strict(),
      readOnly: true,
      tags: ['custom'],
      run: ({ who }) => ({ greeting: `hello ${who}` }),
    });
    const registry = new ToolRegistry();
    registry.registerMany(createAllTools(cwd), 'builtin');
    registry.register(myTool, 'project');

    const selected = registry.select(['coding', '-bash', '+myTool']);
    expect(selected.map((tool) => tool.name)).toEqual(['read', 'edit', 'write', 'myTool']);

    const outcome = await myTool.execute('biz-custom-1', { who: 'operator' });
    expect(outcome.structuredContent).toEqual({ greeting: 'hello operator' });
    await expect(myTool.execute('biz-custom-bad', { who: '' })).rejects.toThrowError(
      ConfigValidationError,
    );
  });

  test('runs a CodeModeHost QuickJS snippet calling a converted Zod tool', async () => {
    const scoreTool = defineTool({
      name: 'score_items',
      description: 'Sums numeric scores',
      schema: z.object({ values: z.array(z.number()) }).strict(),
      readOnly: true,
      run: ({ values }) => ({
        count: values.length,
        total: values.reduce((acc, value) => acc + value, 0),
      }),
    });
    const host = new CodeModeHost({ tools: [toCodemodeTool(scoreTool)], timeoutMs: 5000 });
    hosts.push(host);

    const result = await host.execute(
      'const stats = await tools.score_items({ values: [10, 20, 12] }); return stats;',
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ count: 3, total: 42 });
      expect(result.calls[0]?.status).toBe('ok');
    }
  });

  test('inspects a local trace.jsonl file through createTraceTools', async () => {
    const cwd = await makeWorkspace();
    const tracePath = join(cwd, 'trace.jsonl');
    await writeFile(
      tracePath,
      [
        JSON.stringify({ type: 'run.start', actorId: 'agent-root' }),
        '',
        'malformed-json-row',
        JSON.stringify({ type: 'tool.call', actorId: 'agent-root', tool: 'read' }),
        JSON.stringify({ type: 'run.done', actorId: 'agent-root', ok: true }),
      ].join('\n'),
      'utf8',
    );
    const [traceSummary, traceRead] = createTraceTools(tracePath);
    const summary = await traceSummary.execute('biz-trace-sum', {});
    expect(summary.details).toEqual({
      filePath: tracePath,
      total: 3,
      matched: 3,
      malformed: 1,
      byType: { 'run.start': 1, 'tool.call': 1, 'run.done': 1 },
    });

    const page = await traceRead.execute('biz-trace-read', { offset: 1, limit: 2 });
    expect(page.details.entries.map((entry) => entry.type)).toEqual(['tool.call', 'run.done']);
    expect(page.details.malformed).toHaveLength(1);
    expect(page.details.hasMore).toBe(false);
  });

  test('exposes durable replay policies and execution hooks across registry and custom tools', async () => {
    const cwd = await makeWorkspace();
    const traceTools = createTraceTools(join(cwd, 'trace.jsonl'));
    const memoStore = new Map<string, unknown>();
    const streamed: string[] = [];
    const durableTool = defineTool({
      name: 'emit_report',
      description: 'Streams report lines with durable memoization',
      schema: z.object({ topic: z.string().min(1) }).strict(),
      replay: 'safe',
      run: async ({ topic }, context) => {
        const ticket = await context.memo('ticket', () => `${context.idempotencyKey}:${topic}`);
        context.output(`report:${ticket}\n`);
        context.output('done');
        return undefined;
      },
    });
    const registry = new ToolRegistry();
    registry.registerMany(createAllTools(cwd), 'builtin');
    registry.registerMany(traceTools, 'machine');
    registry.register(durableTool, 'project');

    const expectedPolicies: readonly [ToolReplayPolicy, ToolReplayPolicy][] = [
      [getBuiltinToolReplayPolicy('read'), 'safe'],
      [getBuiltinToolReplayPolicy('bash'), 'unsafe'],
      [getToolReplayPolicy(traceTools[0]), 'safe'],
      [registry.getReplayPolicy('trace_read'), 'safe'],
      [registry.getReplayPolicy('emit_report'), 'safe'],
      [registry.getReplayPolicy('missing_tool'), 'unsafe'],
    ];
    for (const [actual, expected] of expectedPolicies) {
      expect(actual).toBe(expected);
    }

    const hooks: ToolExecutionHooks = {
      idempotencyKey: 'run-42:step-1',
      memo: createMapMemo(memoStore),
      onOutput: (chunk) => streamed.push(chunk),
    };
    const result = await durableTool.execute(
      'biz-durable-1',
      { topic: 'health' },
      undefined,
      hooks,
    );
    expect(streamed).toEqual(['report:run-42:step-1:health\n', 'done']);
    expect(result.content).toEqual([{ type: 'text', text: 'report:run-42:step-1:health\ndone' }]);
    expect(memoStore.get('ticket')).toBe('run-42:step-1:health');
  });
});
