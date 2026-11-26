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
