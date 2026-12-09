import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigValidationError } from '@zf/config';
import { CodeModeHost, createBuiltinToolSet, createTraceTools, defineTool } from '@zf/tools';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { createToolRunContext } from '../../src/custom/run-context.ts';

const tempDirs: string[] = [];
const hosts: CodeModeHost[] = [];
const ctx = createToolRunContext('business');

const makeWorkspace = async (): Promise<string> => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp('.artifacts/zf-tools-business-');
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.dispose()));
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('@zf/tools end-to-end surface', () => {
  test('executes normalized Pi tools against a real workspace directory', async () => {
    const cwd = await makeWorkspace();
    const writeTool = createBuiltinToolSet('coding', cwd).find((tool) => tool.name === 'write');
    const readTool = createBuiltinToolSet('readonly', cwd).find((tool) => tool.name === 'read');
    expect(writeTool).toBeDefined();
    expect(readTool).toBeDefined();
    if (writeTool === undefined || readTool === undefined) {
      throw new Error('Missing built-in tools');
    }
    await writeTool.execute({ path: 'notes.txt', content: 'zedflow\n' }, ctx);
    expect(await readFile(join(cwd, 'notes.txt'), 'utf8')).toBe('zedflow\n');
    expect((await readTool.execute({ path: 'notes.txt' }, ctx)).text).toContain('zedflow');
    expect(readTool.replay).toBe('safe');
    expect(writeTool.replay).toBe('unsafe');
  });

  test('runs a CodeModeHost snippet with compiled schemas and Zod input override', async () => {
    const scoreTool = defineTool({
      name: 'score_items',
      description: 'Sums numeric scores',
      replay: 'safe',
      input: z.object({ values: z.array(z.number()) }).strict(),
      run: ({ values }) => ({ total: values.reduce((acc, value) => acc + value, 0) }),
    });
    const host = new CodeModeHost({ tools: [scoreTool], timeoutMs: 5000 });
    hosts.push(host);
    const result = await host.execute('return await tools.score_items({ values: [10, 20, 12] });');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ total: 42 });
    }
    await expect(scoreTool.execute({ values: ['bad'] }, ctx)).rejects.toThrow(
      ConfigValidationError,
    );
  });

  test('inspects local trace.jsonl through the normalized tool contract', async () => {
    const cwd = await makeWorkspace();
    const file = join(cwd, 'trace.jsonl');
    await writeFile(
      file,
      [
        JSON.stringify({ type: 'run.start', actorId: 'root' }),
        'bad',
        JSON.stringify({ type: 'run.done', actorId: 'root' }),
      ].join('\n'),
    );
    const [summary, read] = createTraceTools(file);
    expect((await summary.execute({}, ctx)).output).toMatchObject({ total: 2, malformed: 1 });
    const page = await read.execute({ offset: 1, limit: 2 }, ctx);
    expect(page.output.entries.map((entry) => entry.type)).toEqual(['run.done']);
    expect(page.output.malformed).toHaveLength(1);
  });

  test('passes caller-owned durable memo, identity, output and cancellation to run', async () => {
    const streamed: string[] = [];
    const tool = defineTool({
      name: 'report',
      description: 'Report',
      replay: 'safe',
      run: async (_input: Record<string, unknown>, context) => {
        const ticket = await context.memo('ticket', () => context.idempotencyKey);
        context.output(ticket);
        return { ticket, aborted: context.signal?.aborted ?? false };
      },
    });
    const signal = new AbortController().signal;
    const result = await tool.execute(
      {},
      { ...ctx, idempotencyKey: 'durable-1', signal, output: (chunk) => streamed.push(chunk) },
    );
    expect(result.output).toEqual({ ticket: 'durable-1', aborted: false });
    expect(streamed).toEqual(['durable-1']);
  });
});
