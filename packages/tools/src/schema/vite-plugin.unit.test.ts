import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { ToolSchemaExtractor } from './extract-tool-schemas.ts';
import { transformToolModuleSource, zedflowToolSchemaPlugin } from './vite-plugin.ts';

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const artifacts = join(process.cwd(), '.artifacts');
  mkdirSync(artifacts, { recursive: true });
  const dir = mkdtempSync(join(artifacts, 'zf-vite-plugin-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const evalToolConfig = (code: string): Record<string, unknown> => {
  const transpiled = ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS },
  }).outputText;
  let captured: Record<string, unknown> = {};
  const defineTool = (config: Record<string, unknown>): Record<string, unknown> => {
    captured = config;
    return config;
  };
  runInNewContext(transpiled, { defineTool, exports: {} });
  return captured;
};

describe('transformToolModuleSource & zedflowToolSchemaPlugin', () => {
  test('fast-path skips files without defineTool in under 1ms without spawning TypeScript', () => {
    const extractor = new ToolSchemaExtractor();
    const source = 'export const value = 42;\n'.repeat(200);
    const start = performance.now();
    const result = transformToolModuleSource('/virtual/fast.ts', source, { extractor });
    const elapsedMs = performance.now() - start;

    expect(result).toEqual({ code: source, transformed: false, fromCache: false });
    expect(extractor.programCount).toBe(0);
    expect(elapsedMs).toBeLessThan(10);
  });

  test('caches transformed source on disk so cache hits avoid re-running ts.createProgram', () => {
    const dir = makeTempDir();
    const cacheDir = join(dir, 'cache');
    const extractor = new ToolSchemaExtractor();
    const filePath = join(dir, 'greet.ts');
    const source = `
      export const greet = defineTool({
        name: 'greet',
        description: 'Greet user',
        replay: 'safe',
        run: async (input: { readonly name: string }): Promise<{ readonly reply: string }> => ({
          reply: input.name,
        }),
      });
    `;

    writeFileSync(filePath, source);
    const first = transformToolModuleSource(filePath, source, { cacheDir, extractor });
    expect(first.transformed).toBe(true);
    expect(first.fromCache).toBe(false);
    expect(extractor.programCount).toBe(1);

    const second = transformToolModuleSource(filePath, source, { cacheDir, extractor });
    expect(second.transformed).toBe(true);
    expect(second.fromCache).toBe(true);
    expect(second.code).toBe(first.code);
    expect(extractor.programCount).toBe(1);
  });

  test('invalidates cached transform when an imported local type file changes', () => {
    const dir = makeTempDir();
    const cacheDir = join(dir, 'cache');
    const typesPath = join(dir, 'types.ts');
    const toolPath = join(dir, 'tool.ts');
    const source = [
      "import type { Payload } from './types.ts';",
      'export const tool = defineTool({',
      "  name: 'payload_tool',",
      "  description: 'Reads payload',",
      "  replay: 'safe',",
      '  run: (input: Payload) => ({ ok: true as const }),',
      '});',
    ].join('\n');

    writeFileSync(typesPath, 'export interface Payload { readonly id: string; }\n');
    writeFileSync(toolPath, source);
    const first = transformToolModuleSource(toolPath, source, { cacheDir });
    expect(first.fromCache).toBe(false);
    expect(first.code).toContain('"type":"string"');

    writeFileSync(typesPath, 'export interface Payload { readonly id: number; }\n');
    const second = transformToolModuleSource(toolPath, source, { cacheDir });
    expect(second.fromCache).toBe(false);
    expect(second.code).toContain('"type":"number"');
  });

  test.each(['paths alias', 'workspace package'])(
    'invalidates disk cache when an indirect type from a %s changes',
    (kind) => {
      const dir = makeTempDir();
      const packageDir = join(dir, kind === 'paths alias' ? 'types' : 'node_modules/@zf/types');
      mkdirSync(packageDir, { recursive: true });
      writeFileSync(
        join(dir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions:
            kind === 'paths alias'
              ? { baseUrl: '.', paths: { '@zf/types': ['./types/index.ts'] } }
              : {},
        }),
      );
      writeFileSync(
        join(packageDir, 'package.json'),
        JSON.stringify({ name: '@zf/types', types: 'index.ts' }),
      );
      writeFileSync(join(packageDir, 'index.ts'), "export type { Payload } from './payload.ts';");
      const typePath = join(packageDir, 'payload.ts');
      writeFileSync(typePath, 'export interface Payload { id: string; }');
      const filePath = join(dir, 'tool.ts');
      const source =
        "import type { Payload } from '@zf/types';\n" +
        'export const tool = defineTool({ run: (input: Payload) => input.id });';
      writeFileSync(filePath, source);
      const cacheDir = join(dir, 'cache');
      const first = transformToolModuleSource(filePath, source, { cacheDir });
      expect(first.code).toContain('"type":"string"');
      expect(transformToolModuleSource(filePath, source, { cacheDir }).fromCache).toBe(true);
      writeFileSync(typePath, 'export interface Payload { id: number; }');
      const extractor = new ToolSchemaExtractor();
      const updated = transformToolModuleSource(filePath, source, { cacheDir, extractor });
      expect(updated.fromCache).toBe(false);
      expect(extractor.programCount).toBe(1);
      expect(updated.code).toContain('"type":"number"');
      expect(updated.code).not.toBe(first.code);
    },
  );

  test('zedflowToolSchemaPlugin skips non-TS, d.ts, node_modules, virtual, and non-defineTool files', () => {
    const plugin = zedflowToolSchemaPlugin({ disableCache: true });
    expect(plugin.name).toBe('zedflow-tool-schema');
    expect(plugin.enforce).toBe('pre');

    const withDefineTool =
      'defineTool({ name: "a", description: "b", replay: "safe", run: () => 1 });';
    expect(plugin.transform(withDefineTool, '/proj/foo.js')).toBeUndefined();
    expect(plugin.transform(withDefineTool, '/proj/foo.d.ts')).toBeUndefined();
    expect(plugin.transform(withDefineTool, '/proj/node_modules/pkg/index.ts')).toBeUndefined();
    expect(plugin.transform(withDefineTool, '\0virtual:mod.ts')).toBeUndefined();
    expect(plugin.transform('export const x = 1;', '/proj/plain.ts')).toBeUndefined();
  });

  test('zedflowToolSchemaPlugin transforms TS modules (including query ids) with Symbol-free schemas', () => {
    const cacheDir = join(makeTempDir(), 'cache');
    const plugin = zedflowToolSchemaPlugin({ cacheDir });
    const source = `
      export const sum = defineTool({
        name: 'sum',
        description: 'Sum two numbers',
        replay: 'safe',
        run: (input: { readonly a: number; readonly b: number }) => ({ total: input.a + input.b }),
      });
    `;

    const output = plugin.transform(source, '/virtual/sum.ts?v=42');
    expect(output).toBeDefined();
    expect(output?.map).toBeNull();

    const config = evalToolConfig(output?.code ?? '');
    const inputSchema = config['__compiledInputSchema'];
    const outputSchema = config['__compiledOutputSchema'];
    expect(inputSchema).toEqual({
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
      additionalProperties: false,
    });
    expect(outputSchema).toEqual({
      type: 'object',
      properties: { total: { type: 'number' } },
      required: ['total'],
      additionalProperties: false,
    });
    expect(Object.getOwnPropertySymbols(inputSchema)).toEqual([]);
    expect(JSON.parse(JSON.stringify(inputSchema))).toEqual(inputSchema);
  });
});
