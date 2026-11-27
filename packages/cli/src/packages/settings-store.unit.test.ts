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
  test('upserts, deduplicates by canonical key, preserves object filters, and removes entries', async () => {
    const paths = await makePaths();
    const store = new PackageSettingsStore(paths);

    await mkdir(paths.projectDir, { recursive: true });
    await writeFile(
      paths.settingsFile('project'),
      JSON.stringify({
        thinking: 'high',
        packages: [{ source: 'npm:@acme/flow@1.0.0', machines: ['reviewer'] }],
      }),
      'utf8',
    );

    const parsedV2 = parsePackageSource('npm:@acme/flow@2.0.0');
    await store.upsert('project', parsedV2.raw, canonicalPackageKey(parsedV2, paths.cwd));
    const entries = await store.readEntries('project');
    expect(entries).toEqual([
      {
        rawEntry: { source: 'npm:@acme/flow@2.0.0', machines: ['reviewer'] },
        source: 'npm:@acme/flow@2.0.0',
        filter: { machines: ['reviewer'] },
      },
    ]);

    expect(getPackageEntrySource(entries[0]?.rawEntry ?? '')).toBe('npm:@acme/flow@2.0.0');
    expect(getPackageEntryFilter(entries[0]?.rawEntry ?? '')).toEqual({ machines: ['reviewer'] });

    const matched = await store.findMatch('project', '@acme/flow');
    expect(matched?.source).toBe('npm:@acme/flow@2.0.0');

    const removed = await store.remove('project', '@acme/flow');
    expect(removed).toEqual({ source: 'npm:@acme/flow@2.0.0', machines: ['reviewer'] });
    expect(await store.readEntries('project')).toEqual([]);

    const persisted = JSON.parse(await readFile(paths.settingsFile('project'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(persisted).toEqual({ thinking: 'high' });
  });
});
