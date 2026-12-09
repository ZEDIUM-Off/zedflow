import { createToolRunContext } from '../custom/run-context.ts';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import {
  createAllTools,
  createBuiltinToolSet,
  createCodingTools,
  createReadOnlyTools,
} from './builtin.ts';

const ctx = createToolRunContext('test');
const tempDirs: string[] = [];

const makeTempDir = async (): Promise<string> => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp('.artifacts/zf-tools-builtin-');
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const expectSymbolFree = (value: unknown): void => {
  if (typeof value !== 'object' || value === null) {
    return;
  }
  expect(Object.getOwnPropertySymbols(value)).toEqual([]);
  Object.values(value).forEach(expectSymbolFree);
};

describe('pi builtin tools facade', () => {
  test('all preset factories return normalized Symbol-free tool schemas', () => {
    for (const factory of [createReadOnlyTools, createCodingTools, createAllTools]) {
      for (const tool of factory(process.cwd())) {
        expectSymbolFree(tool.inputSchema);
        expectSymbolFree(tool.outputSchema);
        expect(tool.validateInput).toBeTypeOf('function');
        expect(tool.execute).toBeTypeOf('function');
        expect(tool.format).toBeTypeOf('function');
      }
    }
  });

  test('createAllTools combines coding and readonly tools without duplicate read', async () => {
    const cwd = await makeTempDir();
    const tools = createAllTools(cwd);
    const names = tools.map((tool) => tool.name);
    expect(names).toHaveLength(7);
    expect(new Set(names).size).toBe(7);
    expect(names).toEqual(['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls']);
  });

  test('createBuiltinToolSet switches cleanly across presets', async () => {
    const cwd = await makeTempDir();
    expect(createBuiltinToolSet('coding', cwd).map((tool) => tool.name)).toEqual([
      'read',
      'bash',
      'edit',
      'write',
    ]);
    expect(createBuiltinToolSet('readonly', cwd).map((tool) => tool.name)).toEqual([
      'read',
      'grep',
      'find',
      'ls',
    ]);
    expect(createBuiltinToolSet('all', cwd).map((tool) => tool.name)).toHaveLength(7);
  });

  test('created read tool executes against a real file in cwd', async () => {
    const cwd = await makeTempDir();
    await writeFile(join(cwd, 'hello.txt'), 'hello zedflow\n', 'utf8');
    const readTool = createBuiltinToolSet('readonly', cwd).find((tool) => tool.name === 'read');
    expect(readTool).toBeDefined();
    if (readTool === undefined) {
      return;
    }
    const result = await readTool.execute({ path: 'hello.txt' }, ctx);
    expect(result.text).toContain('hello zedflow');
  });
});
