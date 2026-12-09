import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import {
  extractToolSchemas,
  mayContainDefineTool,
  ToolSchemaExtractor,
} from './extract-tool-schemas.ts';
import { ToolSchemaExtractionError } from './type-to-json-schema.ts';

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const artifacts = join(process.cwd(), '.artifacts');
  mkdirSync(artifacts, { recursive: true });
  const dir = mkdtempSync(join(artifacts, 'zf-extract-tool-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const evaluateInjectedCall = (code: string): Record<string, unknown>[] => {
  const transpiled = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const calls: Record<string, unknown>[] = [];
  const defineTool = (config: Record<string, unknown>): Record<string, unknown> => {
    calls.push(config);
    return config;
  };
  runInNewContext(transpiled, { defineTool, exports: {} });
  return calls;
};

describe('extractToolSchemas', () => {
  test('fast-path skips files without defineTool without creating a ts.Program', () => {
    const extractor = new ToolSchemaExtractor();
    const source = 'export const add = (a: number, b: number): number => a + b;\n';
    expect(mayContainDefineTool(source)).toBe(false);
    const result = extractor.extract('/virtual/plain.ts', source);
    expect(result).toEqual({ code: source, transformed: false, toolCount: 0, dependencies: [] });
    expect(extractor.programCount).toBe(0);
  });

  test('injects compiled input and output schemas for async arrow run and preserves line count', () => {
    const source = [
      'export const greet = defineTool({',
      "  name: 'greet',",
      "  description: 'Greet a user',",
      "  replay: 'safe',",
      '  run: async (input: { readonly name: string; readonly loud?: boolean }): Promise<{ readonly message: string }> => ({',
      '    message: input.loud ? input.name.toUpperCase() : input.name,',
      '  }),',
      '});',
    ].join('\n');
    const result = extractToolSchemas('/virtual/greet.ts', source);
    expect(result.transformed).toBe(true);
    expect(result.toolCount).toBe(1);
    expect(result.code.split('\n')).toHaveLength(source.split('\n').length);

    const [captured] = evaluateInjectedCall(result.code);
    expect(captured?.['__compiledInputSchema']).toEqual({
      type: 'object',
      properties: { name: { type: 'string' }, loud: { type: 'boolean' } },
      required: ['name'],
      additionalProperties: false,
    });
    expect(captured?.['__compiledOutputSchema']).toEqual({
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    });
  });

  test('supports sync arrow and method shorthand across multiple tools in one file', () => {
    const source = `
      export const a = defineTool({
        name: 'sync_fn',
        description: 'Sync',
        replay: 'safe',
        run: (input: { count: number }) => ({ doubled: input.count * 2 }),
      });
      export const b = defineTool({
        name: 'method_fn',
        description: 'Method',
        replay: 'safe',
        async run(input: { text: string }): Promise<string> {
          return input.text;
        },
      });
    `;
    const result = extractToolSchemas('/virtual/multi.ts', source);
    expect(result.transformed).toBe(true);
    expect(result.toolCount).toBe(2);
    const calls = evaluateInjectedCall(result.code);
    expect(calls[0]?.['__compiledInputSchema']).toEqual({
      type: 'object',
      properties: { count: { type: 'number' } },
      required: ['count'],
      additionalProperties: false,
    });
    expect(calls[0]?.['__compiledOutputSchema']).toEqual({
      type: 'object',
      properties: { doubled: { type: 'number' } },
      required: ['doubled'],
      additionalProperties: false,
    });
    expect(calls[1]?.['__compiledOutputSchema']).toEqual({ type: 'string' });
  });

  test('supports function expression and 0-parameter run default empty object input schema', () => {
    const source = `
      export const c = defineTool({
        name: 'zero_param',
        description: 'Zero params',
        replay: 'safe',
        run: function () {
          return { ok: true as const };
        },
      });
    `;
    const result = extractToolSchemas('/virtual/zero.ts', source);
    expect(result.transformed).toBe(true);
    const [call] = evaluateInjectedCall(result.code);
    expect(call?.['__compiledInputSchema']).toEqual({
      type: 'object',
      properties: {},
      additionalProperties: false,
    });
    expect(call?.['__compiledOutputSchema']).toEqual({
      type: 'object',
      properties: { ok: { type: 'boolean', const: true } },
      required: ['ok'],
      additionalProperties: false,
    });
  });

  test('bypasses extraction for explicit Zod input/output overrides and is idempotent', () => {
    const extractor = new ToolSchemaExtractor();
    const bothProvided = `
      export const fullZod = defineTool({
        name: 'full_zod',
        description: 'Uses Zod for both',
        replay: 'safe',
        input: fakeInputSchema,
        output: fakeOutputSchema,
        run: (input: { a: string }) => input.a,
      });
    `;
    expect(extractor.extract('/virtual/zod-both.ts', bothProvided)).toEqual({
      code: bothProvided,
      transformed: false,
      toolCount: 0,
      dependencies: [],
    });
    expect(extractor.programCount).toBe(0);

    const partialZod = `
      const fakeSchema = {};
      export const inputOnly = defineTool({
        name: 'input_override',
        description: 'Input override only',
        replay: 'safe',
        input: fakeSchema,
        run: (input: { a: string }): { len: number } => ({ len: input.a.length }),
      });
    `;
    const first = extractor.extract('/virtual/zod-partial.ts', partialZod);
    expect(first.transformed).toBe(true);
    expect(extractor.programCount).toBe(1);
    const [call] = evaluateInjectedCall(first.code);
    expect(call?.['__compiledInputSchema']).toBeUndefined();
    expect(call?.['__compiledOutputSchema']).toEqual({
      type: 'object',
      properties: { len: { type: 'number' } },
      required: ['len'],
      additionalProperties: false,
    });

    const second = extractor.extract('/virtual/zod-partial.ts', first.code);
    expect(second).toEqual({
      code: first.code,
      transformed: false,
      toolCount: 0,
      dependencies: [],
    });
    expect(extractor.programCount).toBe(1);
  });

  test('resolves imported TypeScript interfaces across local files', () => {
    const dir = makeTempDir();
    writeFileSync(
      join(dir, 'types.ts'),
      'export interface SearchInput {\n  /** Query string */\n  readonly query: string;\n}\n',
    );
    const toolPath = join(dir, 'search-tool.ts');
    const source = [
      "import type { SearchInput } from './types.ts';",
      'export const search = defineTool({',
      "  name: 'search',",
      "  description: 'Search docs',",
      "  replay: 'safe',",
      '  run: async (input: SearchInput): Promise<readonly string[]> => [input.query],',
      '});',
    ].join('\n');
    writeFileSync(toolPath, source);

    const result = extractToolSchemas(toolPath, source);
    expect(result.transformed).toBe(true);
    const stripped = result.code.replace(/^import[^\n]+\n/, '');
    const [call] = evaluateInjectedCall(stripped);
    expect(call?.['__compiledInputSchema']).toEqual({
      type: 'object',
      properties: { query: { type: 'string', description: 'Query string' } },
      required: ['query'],
      additionalProperties: false,
    });
    expect(call?.['__compiledOutputSchema']).toEqual({
      type: 'array',
      items: { type: 'string' },
    });
  });

  test('throws ToolSchemaExtractionError on unsupported run parameter or return type', () => {
    const badSource = `
      export const bad = defineTool({
        name: 'bad_tool',
        description: 'Takes a Date',
        replay: 'safe',
        run: (input: { when: Date }) => ({ ok: Boolean(input.when) }),
      });
    `;
    expect(() => extractToolSchemas('/virtual/bad.ts', badSource)).toThrowError(
      ToolSchemaExtractionError,
    );
  });
});
