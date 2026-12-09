import { ConfigValidationError } from '@zf/config';
import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { defineTool, type ZedflowTool } from './define-tool.ts';
import { createToolRunContext } from './run-context.ts';

const ctx = createToolRunContext('test');

describe('defineTool', () => {
  test('extracts exact schemas through Vite and validates both directions', async () => {
    const tool = defineTool({
      name: 'double',
      description: 'Double x',
      replay: 'safe',
      run: async (input: { x: number }) => ({ y: input.x * 2 }),
      format: (output) => `y=${output.y}`,
    });
    expect(tool.inputSchema).toEqual({
      type: 'object',
      properties: { x: { type: 'number' } },
      required: ['x'],
      additionalProperties: false,
    });
    expect(tool.outputSchema).toEqual({
      type: 'object',
      properties: { y: { type: 'number' } },
      required: ['y'],
      additionalProperties: false,
    });
    expect(await tool.execute({ x: 2 }, ctx)).toEqual({ output: { y: 4 }, text: 'y=4' });
    await expect(tool.execute({ x: 'bad' }, ctx)).rejects.toThrow(ConfigValidationError);
    await expect(tool.execute({ x: Number.MAX_VALUE }, ctx)).rejects.toThrow(ConfigValidationError);
  });

  test('honors Zod overrides including output validation and default formatting', async () => {
    const tool = defineTool({
      name: 'positive',
      description: 'Positive',
      replay: 'unsafe',
      input: z.number(),
      output: z.number().positive(),
      run: (value) => value,
    });
    await expect(tool.execute(-1, ctx)).rejects.toThrow(ConfigValidationError);
    expect(await tool.execute(2, ctx)).toEqual({ output: 2, text: '2' });
    const echo = defineTool({
      name: 'echo',
      description: 'Echo',
      replay: 'safe',
      run: (text: string) => text,
    });
    expect((await echo.execute('hi', ctx)).text).toBe('hi');
  });

  test('advertises defaulted Zod input fields as optional and output fields as required', async () => {
    const schema = z.object({ count: z.number().default(3) });
    const tool = defineTool({
      name: 'defaults',
      description: 'Defaulted input',
      replay: 'safe',
      input: schema,
      output: schema,
      run: (input) => input,
    });
    expect(tool.inputSchema['required'] ?? []).not.toContain('count');
    expect(tool.outputSchema['required']).toContain('count');
    expect(await tool.execute({}, ctx)).toEqual({ output: { count: 3 }, text: '{"count":3}' });
  });

  test('exposes covariant typed validation and safely formats unknown output', async () => {
    const typed = defineTool({
      name: 'typed',
      description: 'Typed',
      replay: 'safe',
      run: (input: { x: number }) => ({ y: input.x }),
      format: (output) => `y=${output.y}`,
    });
    const tools: readonly ZedflowTool[] = [typed];
    expect(typed.validateInput({ x: 2 }).x).toBe(2);
    expect(() => typed.validateInput({ x: 'bad' })).toThrow(ConfigValidationError);
    expect(tools[0]?.format({ y: 2 })).toBe('y=2');
    expect(() => tools[0]?.format({ y: 'bad' })).toThrow(ConfigValidationError);
    expect((await typed.execute({ x: 2 }, ctx)).output.y).toBe(2);
  });

  test('fails loudly without transform or overrides and validates metadata', () => {
    const config = {
      name: 'missing',
      description: 'Missing',
      replay: 'safe' as const,
      run: (x: string) => x,
    };
    expect(() => defineTool(config)).toThrow('Missing tool schema');
    expect(() =>
      defineTool({ ...config, name: '123-invalid', input: z.string(), output: z.string() }),
    ).toThrow(ConfigValidationError);
    expect(() =>
      defineTool({ ...config, description: ' ', input: z.string(), output: z.string() }),
    ).toThrow(ConfigValidationError);
  });
});
