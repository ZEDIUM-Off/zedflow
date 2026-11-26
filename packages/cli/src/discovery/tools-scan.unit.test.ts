import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { ToolScanner } from './tools-scan.ts';

const dirs: string[] = [];

const makeWorkspace = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-tools-scan-'));
  dirs.push(root);
  const cwd = join(root, 'project');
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

describe('ToolScanner', () => {
  test('discovers builtins and enforces project > global > builtin precedence', async () => {
    const paths = await makeWorkspace();
    const globalToolDir = join(paths.toolsDir('global'), 'customTool');
    const projectToolDir = join(paths.toolsDir('project'), 'customTool');
    await mkdir(globalToolDir, { recursive: true });
    await mkdir(projectToolDir, { recursive: true });

    await writeFile(
      join(globalToolDir, 'tool.zf.json'),
      JSON.stringify({ name: 'customTool', description: 'Global custom tool', readOnly: true }),
      'utf8',
    );
    await writeFile(
      join(paths.toolsDir('global'), 'globalOnly.zf.json'),
      JSON.stringify({ name: 'globalOnly', description: 'Global only tool' }),
      'utf8',
    );
    await writeFile(
      join(projectToolDir, 'tool.zf.json'),
      JSON.stringify({ name: 'customTool', description: 'Project override', entry: './index.ts' }),
      'utf8',
    );

    const scanner = new ToolScanner(paths);
    const list = await scanner.list();
    expect(list.some((item) => item.name === 'read' && item.scope === 'builtin')).toBe(true);
    expect(await scanner.get('globalOnly')).toMatchObject({ scope: 'global' });
    expect(await scanner.get('customTool')).toMatchObject({
      scope: 'project',
      description: 'Project override',
      entryPath: join(projectToolDir, 'index.ts'),
    });
  });
});
