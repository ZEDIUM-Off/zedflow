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

const writeJson = async (file: string, value: unknown) => {
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, JSON.stringify(value), 'utf8');
};

const seedLayeredTools = async (paths: ScopePaths) => {
  const globalPkgDir = join(paths.gitPackagesDir('global'), 'github.com', 'acme', 'tools-pack');
  const projectPkgDir = join(paths.cwd, 'local-tools-pkg');

  await writeJson(join(globalPkgDir, 'tools', 'layeredTool.zf.json'), {
    name: 'layeredTool',
    description: 'Global pkg',
    replay: 'safe',
  });
  await writeJson(join(globalPkgDir, 'tools', 'globalPkgTool.zf.json'), {
    name: 'globalPkgTool',
    description: 'From global git pkg',
    replay: 'safe',
  });
  await writeJson(join(paths.toolsDir('global'), 'layeredTool', 'tool.zf.json'), {
    name: 'layeredTool',
    description: 'Global local',
    readOnly: true,
  });
  await writeJson(join(projectPkgDir, 'tools', 'layeredTool.zf.json'), {
    name: 'layeredTool',
    description: 'Project pkg',
  });
  await writeJson(join(projectPkgDir, 'tools', 'projPkgTool.zf.json'), {
    name: 'projPkgTool',
    description: 'Project pkg only',
    readOnly: true,
  });
  await writeJson(join(paths.toolsDir('project'), 'layeredTool', 'tool.zf.json'), {
    name: 'layeredTool',
    description: 'Project local override',
    entry: './index.ts',
    replay: 'safe',
  });
  await writeJson(paths.settingsFile('global'), { packages: ['github.com/acme/tools-pack'] });
  await writeJson(paths.settingsFile('project'), { packages: ['./local-tools-pkg'] });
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
  test('populates builtin replay policy and enforces 5-tier package and scope precedence', async () => {
    const paths = await makeWorkspace();
    await seedLayeredTools(paths);

    const scanner = new ToolScanner(paths);
    expect(await scanner.get('read')).toMatchObject({
      scope: 'builtin',
      readOnly: true,
      replay: 'safe',
    });
    expect(await scanner.get('bash')).toMatchObject({
      scope: 'builtin',
      readOnly: false,
      replay: 'unsafe',
    });
    expect(await scanner.get('globalPkgTool')).toMatchObject({
      scope: 'global',
      replay: 'safe',
      packageSource: 'github.com/acme/tools-pack',
    });
    expect(await scanner.get('projPkgTool')).toMatchObject({
      scope: 'project',
      replay: 'unsafe',
      packageSource: './local-tools-pkg',
    });
    expect(await scanner.get('layeredTool')).toMatchObject({
      scope: 'project',
      description: 'Project local override',
      replay: 'safe',
      entryPath: join(paths.toolsDir('project'), 'layeredTool', 'index.ts'),
    });
  });
});
