import { ConfigValidationError } from '@zf/config';
import { describe, expect, test } from 'vite-plus/test';
import { createToolRunContext } from '../custom/run-context.ts';
import {
  createBashTool,
  createEditTool,
  createFindTool,
  createGrepTool,
  createLsTool,
  createReadTool,
  createWriteTool,
  normalizeBuiltin,
} from './builtin-adapter.ts';

const expectSymbolFree = (value: unknown): void => {
  if (typeof value !== 'object' || value === null) {
    return;
  }
  expect(Object.getOwnPropertySymbols(value)).toEqual([]);
  Object.values(value).forEach(expectSymbolFree);
};

describe('builtin-adapter', () => {
  test('normalizes every individual factory with plain schemas and replay policies', () => {
    const factories = [
      createReadTool,
      createGrepTool,
      createFindTool,
      createLsTool,
      createBashTool,
      createEditTool,
      createWriteTool,
    ];
    const tools = factories.map((factory) => factory(process.cwd()));
    for (const tool of tools) {
      expectSymbolFree(tool.inputSchema);
      expectSymbolFree(tool.outputSchema);
      expect(tool.replay).toBe(
        ['read', 'grep', 'find', 'ls'].includes(tool.name) ? 'safe' : 'unsafe',
      );
      expect(tool.validateInput).toBeTypeOf('function');
      expect(tool.execute).toBeTypeOf('function');
      expect(tool.format).toBeTypeOf('function');
    }
  });

  test('validates input and forwards caller identity and cancellation to Pi', async () => {
    const ctx = createToolRunContext('adapter', new AbortController().signal);
    const tool = normalizeBuiltin({
      name: 'read',
      description: 'Read',
      parameters: { type: 'string', [Symbol('kind')]: 'String' },
      execute: async (id: string, input: string, signal?: AbortSignal) => {
        expect(id).toBe(ctx.toolCallId);
        expect(signal).toBe(ctx.signal);
        return { content: [{ type: 'text' as const, text: input }], details: {} };
      },
    });
    expectSymbolFree(tool.inputSchema);
    expect(tool.validateInput('hello')).toBe('hello');
    expect(() => tool.validateInput(3)).toThrow(ConfigValidationError);
    await expect(tool.execute(3, ctx)).rejects.toThrow(ConfigValidationError);
    expect(await tool.execute('hello', ctx)).toMatchObject({ text: 'hello' });
  });
});
