import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigValidationError } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { TsModuleLoader } from './ts-loader.ts';

const dirs: string[] = [];
const makeTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-loader-'));
  dirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('TsModuleLoader', () => {
  test('loads native machine packages and rejects invalid modules', async () => {
    const dir = await makeTempDir();
    const file = join(dir, 'flow.ts');
    await writeFile(
      file,
      `import { defineMachinePackage } from '@zf/kit';
import { createMachine } from 'xstate';
export const machinePackage = defineMachinePackage({ id: 'temp-flow', description: 'Temporary flow',
createLogic: () => createMachine({ id: 'temp-flow', initial: 'idle', states: { idle: {} } }) });`,
    );
    const loader = new TsModuleLoader(true);
    const loaded = await loader.loadMachine(file);
    expect(loaded.machinePackage?.id).toBe('temp-flow');
    expect(loaded.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    await writeFile(file, 'export const value = 42;');
    await expect(loader.loadMachine(file)).rejects.toThrow(/must export/);
  });

  test('loads and validates TS configs, tolerates only a missing config file', async () => {
    const dir = await makeTempDir();
    const file = join(dir, 'zedflow.config.ts');
    const loader = new TsModuleLoader(true);
    expect(await loader.loadZedflowConfig(file)).toBeUndefined();
    await writeFile(
      file,
      `import { defineZedflowConfig } from '@zf/config';
export default defineZedflowConfig({ thinking: 'high' });`,
    );
    expect(await loader.loadZedflowConfig(file)).toEqual({ thinking: 'high' });
    await writeFile(file, `export default { thinking: 'invalid' };`);
    await expect(loader.loadZedflowConfig(file)).rejects.toBeInstanceOf(ConfigValidationError);
    await writeFile(file, `import './missing-dependency.ts'; export default {};`);
    await expect(loader.loadZedflowConfig(file)).rejects.toThrow();
  });

  test('injects defineTool input/output schemas while loading inline TS tools', async () => {
    const dir = await makeTempDir();
    const file = join(dir, 'tools.ts');
    await writeFile(
      file,
      `import { defineTool } from '@zf/tools';
export const tool = defineTool({ name: 'echo', description: 'Echo', replay: 'safe',
run: async (input: { text: string }): Promise<{ text: string }> => ({ text: input.text }) });`,
    );
    const script = `import { TsModuleLoader } from ${JSON.stringify(new URL('./ts-loader.ts', import.meta.url).href)};
const { tool } = await new TsModuleLoader(true).loadModule(${JSON.stringify(file)}, ${JSON.stringify(join(dir, 'project', '.zedflow', 'cache'))});
let rejected = false; try { tool.validateInput({ text: 1 }); } catch { rejected = true; }
console.log(JSON.stringify({ inputSchema: tool.inputSchema, outputSchema: tool.outputSchema, rejected }));`;
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['--input-type=module', '--eval', script],
      { cwd: dir },
    );
    const tool = JSON.parse(stdout) as {
      inputSchema: unknown;
      outputSchema: unknown;
      rejected: boolean;
    };
    expect(tool.inputSchema).toMatchObject({
      type: 'object',
      properties: { text: { type: 'string' } },
    });
    expect(tool.outputSchema).toMatchObject({
      type: 'object',
      properties: { text: { type: 'string' } },
    });
    expect(tool.rejected).toBe(true);
    expect(
      await readdir(join(dir, 'project', '.zedflow', 'cache', 'tool-schemas')),
    ).not.toHaveLength(0);
    await expect(access(join(dir, '.zedflow', 'cache'))).rejects.toThrow();
  });
});
