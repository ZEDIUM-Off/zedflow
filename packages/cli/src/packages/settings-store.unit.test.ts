import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import {
  getPackageEntryFilter,
  getPackageEntrySource,
  PackageSettingsStore,
} from './settings-store.ts';
import { canonicalPackageKey, parsePackageSource } from './source-parser.ts';

const dirs: string[] = [];

const makePaths = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-pkg-store-'));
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

describe('PackageSettingsStore', () => {
  test('reads legacy flat packages array, migrates to categorized storage, and preserves filters', async () => {
    const paths = await makePaths();
    const store = new PackageSettingsStore(paths);
    await mkdir(paths.projectDir, { recursive: true });
    await writeFile(
      paths.settingsFile('project'),
      JSON.stringify({
        thinking: 'high',
        packages: [{ source: 'npm:@acme/flow@1.0.0', machines: ['reviewer'], actors: ['judge'] }],
      }),
      'utf8',
    );

    const parsedV2 = parsePackageSource('npm:@acme/flow@2.0.0');
    await store.upsert('project', parsedV2.raw, canonicalPackageKey(parsedV2, paths.cwd));
    const toolPkg = parsePackageSource('npm:@acme/tools@1.0.0');
    await store.upsert('project', toolPkg.raw, canonicalPackageKey(toolPkg, paths.cwd), 'tools');

    const entries = await store.readEntries('project');
    expect(entries).toHaveLength(2);
    expect(getPackageEntrySource(entries[0]?.rawEntry ?? '')).toBe('npm:@acme/flow@2.0.0');
    expect(getPackageEntryFilter(entries[0]?.rawEntry ?? '')).toEqual({
      machines: ['reviewer'],
      actors: ['judge'],
    });
    expect(await store.readEntries('project', 'tools')).toHaveLength(1);
    expect(await store.findMatch('project', '@acme/flow')).toMatchObject({
      category: 'machines',
      source: 'npm:@acme/flow@2.0.0',
    });
  });

  test('removes entries by category and drops empty packages block cleanly', async () => {
    const paths = await makePaths();
    const store = new PackageSettingsStore(paths);
    await mkdir(paths.projectDir, { recursive: true });
    await writeFile(
      paths.settingsFile('project'),
      JSON.stringify({
        thinking: 'high',
        packages: { machines: ['npm:@acme/flow@2.0.0'], tools: ['npm:@acme/tools@1.0.0'] },
      }),
      'utf8',
    );

    const removed = await store.remove('project', '@acme/flow');
    expect(removed?.category).toBe('machines');
    await store.remove('project', '@acme/tools', 'tools');
    expect(await store.readEntries('project')).toEqual([]);

    const persisted = JSON.parse(await readFile(paths.settingsFile('project'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(persisted).toEqual({ thinking: 'high' });
  });
});
