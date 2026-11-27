import { ConfigValidationError } from '@zf/config';
import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { defineTool } from './define-tool.ts';

describe('defineTool', () => {
  test('creates a Zod-backed tool with JSON schema parameters and defaults', async () => {
    const tool = defineTool({
      name: 'sum_numbers',
      description: 'Adds two integers together',
      schema: z.object({ a: z.number(), b: z.number() }).strict(),
      readOnly: true,
      tags: ['math'],
      run: ({ a, b }) => ({ sum: a + b }),
    });
    expect(tool.name).toBe('sum_numbers');
    expect(tool.label).toBe('sum_numbers');
    expect(tool.readOnly).toBe(true);
    expect(tool.replay).toBe('unsafe');
    expect(tool.tags).toEqual(['math']);
    expect(tool.parameters['type']).toBe('object');
    expect(tool.parameters['properties']).toMatchObject({
      a: { type: 'number' },
      b: { type: 'number' },
    });

    const result = await tool.execute('call-1', { a: 3, b: 4 });
    expect(result.details).toEqual({ sum: 7 });
    expect(result.structuredContent).toEqual({ sum: 7 });
    expect(result.content).toEqual([{ type: 'text', text: '{\n  "sum": 7\n}' }]);
  });

  test('supports explicit replay policy and defaults idempotencyKey to toolCallId', async () => {
    const seenKeys: string[] = [];
    const tool = defineTool({
      name: 'fetch_status',
      description: 'Reads current status',
      schema: z.object({}),
      replay: 'safe',
      run: (_input, context) => {
        seenKeys.push(context.idempotencyKey);
        return context.idempotencyKey;
      },
    });
    expect(tool.replay).toBe('safe');

    const first = await tool.execute('call-status-1', {});
    const second = await tool.execute('call-status-2', {}, undefined, {
      idempotencyKey: 'idem-override-99',
    });
    expect(first.details).toBe('call-status-1');
    expect(second.details).toBe('idem-override-99');
    expect(seenKeys).toEqual(['call-status-1', 'idem-override-99']);
  });

  test('passes toolCallId and AbortSignal into run context and formats string output directly', async () => {
    const controller = new AbortController();
    let seenId = '';
    let seenAborted: boolean | undefined;
    const tool = defineTool({
      name: 'echo_text',
      label: 'Echo Text',
      description: 'Echoes text back',
      schema: z.object({ text: z.string().min(1) }),
      run: ({ text }, context) => {
        seenId = context.toolCallId;
        seenAborted = context.signal?.aborted;
        return `echo:${text}`;
      },
    });
    const result = await tool.execute('call-echo-42', { text: 'ok' }, controller.signal);
    expect(tool.label).toBe('Echo Text');
    expect(seenId).toBe('call-echo-42');
    expect(seenAborted).toBe(false);
    expect(result.content).toEqual([{ type: 'text', text: 'echo:ok' }]);
    expect(result.details).toBe('echo:ok');
  });

  test('provides standalone first-write-wins memo per execution', async () => {
    let factoryCalls = 0;
    const tool = defineTool({
      name: 'memo_standalone',
      description: 'Uses standalone memo',
      schema: z.object({}),
      run: async (_input, context) => {
        const first = await context.memo('token', async () => {
          factoryCalls += 1;
          return `tok-${factoryCalls}`;
        });
        const second = await context.memo('token', () => {
          factoryCalls += 1;
          return 'should-not-overwrite';
        });
        const directFirst = await context.memo('label', 'alpha');
        const directSecond = await context.memo('label', 'beta');
        return { first, second, directFirst, directSecond };
      },
    });
    const result = await tool.execute('call-memo-1', {});
    expect(result.details).toEqual({
      first: 'tok-1',
      second: 'tok-1',
      directFirst: 'alpha',
      directSecond: 'alpha',
    });
    expect(factoryCalls).toBe(1);
  });

  test('delegates context.memo to hooks.memo when provided', async () => {
    const seenMemoKeys: string[] = [];
    const customMemo = async <T>(
      key: string,
      valueOrFn: T | (() => Promise<T> | T),
    ): Promise<T> => {
      seenMemoKeys.push(key);
      if (key === 'cached') {
        return 'from-hook' as T;
      }
      return typeof valueOrFn === 'function'
        ? await (valueOrFn as () => Promise<T> | T)()
        : valueOrFn;
    };
    const tool = defineTool({
      name: 'memo_hook',
      description: 'Uses hook memo',
      schema: z.object({}),
      run: async (_input, context) => {
        const cached = await context.memo('cached', () => 'ignored');
        const computed = await context.memo('fresh', () => 'computed');
        return { cached, computed };
      },
    });
    const result = await tool.execute('call-memo-hook', {}, undefined, { memo: customMemo });
    expect(seenMemoKeys).toEqual(['cached', 'fresh']);
    expect(result.details).toEqual({ cached: 'from-hook', computed: 'computed' });
  });

  test('forwards context.output chunks to hooks.onOutput and uses them as result text when run returns undefined', async () => {
    const streamed: string[] = [];
    const streamOnlyTool = defineTool({
      name: 'stream_logs',
      description: 'Streams chunks without returning a value',
      schema: z.object({}),
      run: (_input, context) => {
        context.output('line 1\n');
        context.output('line 2');
        return undefined;
      },
    });
    const streamResult = await streamOnlyTool.execute('call-stream-1', {}, undefined, {
      onOutput: (chunk) => streamed.push(chunk),
    });
    expect(streamed).toEqual(['line 1\n', 'line 2']);
    expect(streamResult.content).toEqual([{ type: 'text', text: 'line 1\nline 2' }]);
    expect('structuredContent' in streamResult).toBe(false);

    const streamedWithReturn: string[] = [];
    const returningTool = defineTool({
      name: 'stream_and_return',
      description: 'Streams progress and returns structured output',
      schema: z.object({}),
      run: (_input, context) => {
        context.output('working...');
        return 'final-result';
      },
    });
    const returnedResult = await returningTool.execute('call-stream-2', {}, undefined, {
      onOutput: (chunk) => streamedWithReturn.push(chunk),
    });
    expect(streamedWithReturn).toEqual(['working...']);
    expect(returnedResult.content).toEqual([{ type: 'text', text: 'final-result' }]);
    expect(returnedResult.details).toBe('final-result');
  });

  test('omits structuredContent when run returns undefined', async () => {
    const tool = defineTool({
      name: 'noop_tool',
      description: 'Performs a no-op',
      schema: z.object({}),
      run: () => undefined,
    });
    const result = await tool.execute('call-noop', {});
    expect(result.content).toEqual([{ type: 'text', text: '' }]);
    expect('structuredContent' in result).toBe(false);
  });

  test('throws ConfigValidationError on invalid tool name or empty description', () => {
    expect(() =>
      defineTool({
        name: '123-invalid',
        description: 'Bad name',
        schema: z.object({}),
        run: () => 'ok',
      }),
    ).toThrowError(ConfigValidationError);

    expect(() =>
      defineTool({
        name: 'valid_name',
        description: '   ',
        schema: z.object({}),
        run: () => 'ok',
      }),
    ).toThrowError(ConfigValidationError);
  });

  test('throws ConfigValidationError when runtime params fail Zod validation', async () => {
    const tool = defineTool({
      name: 'strict_tool',
      description: 'Requires positive count',
      schema: z.object({ count: z.number().int().positive() }).strict(),
      run: ({ count }) => count,
    });
    await expect(tool.execute('call-bad-1', { count: -5 })).rejects.toThrowError(
      ConfigValidationError,
    );
    await expect(tool.execute('call-bad-2', { count: 1, extra: true })).rejects.toThrowError(
      ConfigValidationError,
    );
  });
});
