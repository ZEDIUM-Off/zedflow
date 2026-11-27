import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { MachineCatalog } from '../discovery/catalog.ts';
import { TsModuleLoader } from '../loader/ts-loader.ts';
import { RuntimeToolLoader } from './tool-loader.ts';

const dirs: string[] = [];

const writeCustomTool = async (
  dir: string,
  name: string,
  replay: 'safe' | 'unsafe',
): Promise<void> => {
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'index.ts'),
    `export const tool = {
  name: ${JSON.stringify(name)},
  label: ${JSON.stringify(name)},
  description: ${JSON.stringify(`Tool ${name}`)},
  replay: ${JSON.stringify(replay)},
  parameters: { type: 'object', properties: {} },
  execute: async () => ({ content: [{ type: 'text', text: ${JSON.stringify(name)} }] }),
};`,
    'utf8',
  );
  await writeFile(
    join(dir, 'tool.zf.json'),
    JSON.stringify({ name, description: `Tool ${name}`, entry: './index.ts', replay }),
    'utf8',
  );
};

const makePaths = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-tool-loader-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  return new ScopePaths({ cwd, globalDir });
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('RuntimeToolLoader', () => {
  test('loads builtin, project, and machine-local tools with scope precedence', async () => {
    const paths = await makePaths();
    await writeCustomTool(join(paths.toolsDir('project'), 'echo-custom'), 'echo_custom', 'safe');

    const machineDir = join(paths.machinesDir('project'), 'my-flow');
    await mkdir(machineDir, { recursive: true });
    await writeFile(join(machineDir, 'index.ts'), 'export default {};\n', 'utf8');
    await writeFile(
      join(machineDir, 'machine.zf.json'),
      JSON.stringify({
        id: 'my-flow',
        version: '1.0.0',
        entry: './index.ts',
        toolsDir: './local-tools',
      }),
      'utf8',
    );
    await writeCustomTool(join(machineDir, 'local-tools', 'local-op'), 'machine_op', 'unsafe');

    const entry = await new MachineCatalog(paths).get('my-flow');
    expect(entry).toBeDefined();
    if (entry === undefined) {
      return;
    }

    const registry = await new RuntimeToolLoader().buildRegistry(
      paths,
      entry,
      new TsModuleLoader(true),
    );
    expect(registry.getScope('read')).toBe('builtin');
    expect(registry.getScope('echo_custom')).toBe('project');
    expect(registry.getReplayPolicy('echo_custom')).toBe('safe');
    expect(registry.getScope('machine_op')).toBe('machine');
    expect(registry.getReplayPolicy('machine_op')).toBe('unsafe');
  });
});
