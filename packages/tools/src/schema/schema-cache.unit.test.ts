import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import {
  collectSchemaDependencies,
  computeSchemaCacheKey,
  TOOL_SCHEMA_EXTRACTOR_VERSION,
  ToolSchemaCache,
} from './schema-cache.ts';

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const artifacts = join(process.cwd(), '.artifacts');
  mkdirSync(artifacts, { recursive: true });
  const dir = mkdtempSync(join(artifacts, 'zf-schema-cache-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('ToolSchemaCache', () => {
  test('returns undefined on miss and returns stored entry on hit via atomic write', () => {
    const cacheDir = join(makeTempDir(), '.zedflow', 'cache', 'tool-schemas');
    const cache = new ToolSchemaCache({ cacheDir });
    const key = computeSchemaCacheKey('/proj/tool.ts', 'const a = 1;');
    expect(cache.get(key)).toBeUndefined();

    cache.set(key, {
      version: TOOL_SCHEMA_EXTRACTOR_VERSION,
      code: 'const a = 2;',
      transformed: true,
      dependencies: [],
    });
    expect(cache.get(key)).toEqual({
      version: TOOL_SCHEMA_EXTRACTOR_VERSION,
      code: 'const a = 2;',
      transformed: true,
      dependencies: [],
    });
    const raw = JSON.parse(readFileSync(join(cacheDir, `${key}.json`), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(raw['code']).toBe('const a = 2;');
  });

  test('invalidates on version, source, changed dependencies, and deleted dependencies', () => {
    const dir = makeTempDir();
    const cacheDir = join(dir, 'cache');
    const typesFile = join(dir, 'types.ts');
    const toolFile = join(dir, 'tool.ts');
    const source = 'export const x = 1;';
    writeFileSync(typesFile, 'export interface Input { a: string; }');
    const program = ts.createProgram([typesFile], { noLib: true, types: [] });
    const dependencies = collectSchemaDependencies(program);
    expect(dependencies).toHaveLength(1);
    const key = computeSchemaCacheKey(toolFile, source, '1');
    expect(key).not.toBe(computeSchemaCacheKey(toolFile, source, '2'));
    expect(key).not.toBe(computeSchemaCacheKey(toolFile, 'changed', '1'));
    const cache = new ToolSchemaCache({ cacheDir, version: '1' });
    cache.set(key, { version: '1', code: 'compiled', transformed: true, dependencies });
    expect(cache.get(key)?.code).toBe('compiled');
    expect(new ToolSchemaCache({ cacheDir, version: '2' }).get(key)).toBeUndefined();
    writeFileSync(typesFile, 'export interface Input { a: number; }');
    expect(cache.get(key)).toBeUndefined();
    rmSync(typesFile);
    expect(cache.get(key)).toBeUndefined();
  });

  test('recovers cleanly from corrupt JSON or malformed cache entries', () => {
    const cacheDir = join(makeTempDir(), 'cache');
    const cache = new ToolSchemaCache({ cacheDir });
    const key = computeSchemaCacheKey('/proj/corrupt.ts', 'source');
    cache.set(key, {
      version: TOOL_SCHEMA_EXTRACTOR_VERSION,
      code: 'ok',
      transformed: true,
      dependencies: [],
    });

    writeFileSync(join(cacheDir, `${key}.json`), '{not-valid-json');
    expect(cache.get(key)).toBeUndefined();

    writeFileSync(join(cacheDir, `${key}.json`), JSON.stringify({ unexpected: true }));
    expect(cache.get(key)).toBeUndefined();

    cache.set(key, {
      version: TOOL_SCHEMA_EXTRACTOR_VERSION,
      code: 'recovered',
      transformed: true,
      dependencies: [],
    });
    expect(cache.get(key)?.code).toBe('recovered');
  });

  test('falls back gracefully without throwing when cache directory is unwritable', () => {
    const dir = makeTempDir();
    const blockingFile = join(dir, 'not-a-directory');
    writeFileSync(blockingFile, 'file');
    const unwritableCacheDir = join(blockingFile, 'nested', 'tool-schemas');
    const cache = new ToolSchemaCache({ cacheDir: unwritableCacheDir });
    const key = computeSchemaCacheKey('/proj/tool.ts', 'source');

    expect(() =>
      cache.set(key, {
        version: TOOL_SCHEMA_EXTRACTOR_VERSION,
        code: 'transformed',
        transformed: true,
        dependencies: [],
      }),
    ).not.toThrow();
    expect(cache.get(key)).toBeUndefined();
  });
});
