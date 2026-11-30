import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { ActorScanner } from './actors-scan.ts';

const dirs: string[] = [];

const makeWorkspace = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-actors-scan-'));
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

const seedLayeredActors = async (paths: ScopePaths) => {
  const globalGitMachinePkg = join(
    paths.gitPackagesDir('global', 'machines'),
    'github.com',
    'acme',
    'review-bundle',
  );
  const projectActorPkg = join(
    paths.npmPackagesDir('project', 'actors'),
    'node_modules',
    '@acme',
    'actors-pack',
  );
  await writeJson(join(globalGitMachinePkg, 'actors', 'nestedJudge', 'actor.zf.json'), {
    id: 'nestedJudge',
    description: 'Actor nested inside a machines git package',
    entry: './index.ts',
    replay: 'safe',
  });
  await writeJson(join(globalGitMachinePkg, 'actors', 'layeredActor', 'actor.zf.json'), {
    id: 'layeredActor',
    description: 'Global pkg actor',
    entry: './index.ts',
  });
  await writeJson(join(projectActorPkg, 'actors', 'layeredActor', 'actor.zf.json'), {
    id: 'layeredActor',
    description: 'Project actors npm pkg',
    entry: './index.ts',
    replay: 'safe',
  });
  await writeJson(join(paths.actorsDir('project'), 'layeredActor', 'actor.zf.json'), {
    id: 'layeredActor',
    description: 'Project local actor override',
    entry: './local.ts',
    replay: 'safe',
    tags: ['local'],
  });
  await writeJson(paths.settingsFile('global'), {
    packages: { machines: ['github.com/acme/review-bundle'] },
  });
  await writeJson(paths.settingsFile('project'), {
    packages: { actors: ['npm:@acme/actors-pack'] },
  });
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('ActorScanner', () => {
  test('discovers packaged and local actors across categories with project > global precedence and skips npm/git dirs', async () => {
    const paths = await makeWorkspace();
    await seedLayeredActors(paths);

    const scanner = new ActorScanner(paths);
    expect(await scanner.get('nestedJudge')).toMatchObject({
      scope: 'global',
      replay: 'safe',
      packageSource: 'github.com/acme/review-bundle',
    });
    expect(await scanner.get('layeredActor')).toMatchObject({
      scope: 'project',
      description: 'Project local actor override',
      replay: 'safe',
      tags: ['local'],
      entryPath: join(paths.actorsDir('project'), 'layeredActor', 'local.ts'),
    });
    expect((await scanner.list()).map((actor) => actor.id)).toEqual([
      'layeredActor',
      'nestedJudge',
    ]);
  });
});
