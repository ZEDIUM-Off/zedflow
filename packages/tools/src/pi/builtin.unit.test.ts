import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import {
  createAllTools,
  createBuiltinToolSet,
  getBuiltinToolReplayPolicy,
  getPresetToolNames,
  isBuiltinToolName,
  listBuiltinToolNames,
} from './builtin.ts';

const tempDirs: string[] = [];

const makeTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-tools-builtin-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('pi builtin tools facade', () => {
  test('lists all 7 builtin tool names as a fresh copy', () => {
    const names = listBuiltinToolNames();
    expect(names).toEqual(['read', 'edit', 'write', 'bash', 'grep', 'find', 'ls']);
    expect(isBuiltinToolName('read')).toBe(true);
    expect(isBuiltinToolName('ls')).toBe(true);
    expect(isBuiltinToolName('custom_tool')).toBe(false);
  });

  test('classifies readonly builtin tools as safe for replay and mutating or unknown tools as unsafe', () => {
    expect(getBuiltinToolReplayPolicy('read')).toBe('safe');
    expect(getBuiltinToolReplayPolicy('grep')).toBe('safe');
    expect(getBuiltinToolReplayPolicy('find')).toBe('safe');
    expect(getBuiltinToolReplayPolicy('ls')).toBe('safe');
    expect(getBuiltinToolReplayPolicy('bash')).toBe('unsafe');
    expect(getBuiltinToolReplayPolicy('edit')).toBe('unsafe');
    expect(getBuiltinToolReplayPolicy('write')).toBe('unsafe');
    expect(getBuiltinToolReplayPolicy('unknown_tool')).toBe('unsafe');
  });

  test('expands builtin preset names for coding, readonly, and all', () => {
    expect(getPresetToolNames('coding')).toEqual(['read', 'bash', 'edit', 'write']);
    expect(getPresetToolNames('readonly')).toEqual(['read', 'grep', 'find', 'ls']);
    expect(getPresetToolNames('all')).toEqual([
      'read',
      'edit',
      'write',
      'bash',
      'grep',
      'find',
      'ls',
    ]);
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
    expect(createBuiltinToolSet(cwd, 'coding').map((tool) => tool.name)).toEqual([
      'read',
      'bash',
      'edit',
      'write',
    ]);
    expect(createBuiltinToolSet(cwd, 'readonly').map((tool) => tool.name)).toEqual([
      'read',
      'grep',
      'find',
      'ls',
    ]);
    expect(createBuiltinToolSet(cwd, 'all').map((tool) => tool.name)).toHaveLength(7);
  });

  test('created read tool executes against a real file in cwd', async () => {
    const cwd = await makeTempDir();
    await writeFile(join(cwd, 'hello.txt'), 'hello zedflow\n', 'utf8');
    const readTool = createBuiltinToolSet(cwd, 'readonly').find((tool) => tool.name === 'read');
    expect(readTool).toBeDefined();
    if (readTool === undefined) {
      return;
    }
    const result = await readTool.execute('call-read-1', { path: 'hello.txt' });
    const firstBlock = result.content[0];
    expect(firstBlock?.type).toBe('text');
    if (firstBlock?.type === 'text') {
      expect(firstBlock.text).toContain('hello zedflow');
    }
  });
});
