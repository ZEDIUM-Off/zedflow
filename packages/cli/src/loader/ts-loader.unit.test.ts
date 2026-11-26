import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { TsModuleLoader } from './ts-loader.ts';

const dirs: string[] = [];

const makeTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-loader-'));
  dirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('TsModuleLoader', () => {
  test('loads a TypeScript machine package dynamically without importing @zf/ai', async () => {
    const sourcePath = fileURLToPath(new URL('./ts-loader.ts', import.meta.url));
    const sourceText = await readFile(sourcePath, 'utf8');
    expect(sourceText).not.toContain('@zf/ai');

    const dir = await makeTempDir();
    const entry = join(dir, 'flow.ts');
    await writeFile(
      entry,
      [
        "import { defineMachinePackage } from '@zf/kit';",
        "import { createMachine } from 'xstate';",
        'export const machinePackage = defineMachinePackage({',
        "  id: 'temp-flow',",
        "  description: 'Temporary flow',",
        "  createLogic: () => createMachine({ id: 'temp-flow', initial: 'idle', states: { idle: {} } }),",
        '});',
      ].join('\n'),
      'utf8',
    );

    const loader = new TsModuleLoader(true);
    const loaded = await loader.loadMachine(entry);
    expect(loaded.machinePackage?.id).toBe('temp-flow');
    expect(loaded.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  test('loads a custom tool module and rejects invalid modules', async () => {
    const dir = await makeTempDir();
    const toolFile = join(dir, 'echo-tool.ts');
    await writeFile(
      toolFile,
      [
        'export const tool = {',
        "  name: 'echo',",
        "  description: 'Echoes input',",
        "  execute: async () => ({ content: [{ type: 'text', text: 'ok' }] }),",
        '};',
      ].join('\n'),
      'utf8',
    );

    const loader = new TsModuleLoader(true);
    const loadedTool = await loader.loadTool(toolFile);
    expect(loadedTool.name).toBe('echo');

    const emptyFile = join(dir, 'empty.ts');
    await writeFile(emptyFile, 'export const value = 42;\n', 'utf8');
    await expect(loader.loadMachine(emptyFile)).rejects.toThrow(/must export/);
  });
});
