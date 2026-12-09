import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { listRunDirectories, matchesRunFilter, parseRunMeta, removeRunMeta } from './run-meta.ts';
import type { RunIndexEntry } from './run-index.ts';

const entry: RunIndexEntry = {
  runId: 'run',
  machineId: 'machine',
  status: 'running',
  createdAt: 'now',
  updatedAt: 'now',
  checkpointCount: 0,
};
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test('parseRunMeta validates identity, metadata and usage without accepting legacy indexes', () => {
  expect(parseRunMeta(entry, 'run')).toEqual(entry);
  for (const invalid of [
    null,
    [],
    { version: 1, entries: {} },
    { ...entry, runId: 'other' },
    { ...entry, checkpointCount: -1 },
    { ...entry, parentRunId: '../bad' },
    { ...entry, childActorId: 1 },
    { ...entry, selfUsage: { inputTokens: 1 } },
    { ...entry, status: 'invalid' },
  ]) {
    expect(() => parseRunMeta(invalid, 'run')).toThrow(/Invalid run metadata/);
  }
  expect(matchesRunFilter(entry, {})).toBe(true);
  expect(matchesRunFilter(entry, { machineId: 'other' })).toBe(false);
  expect(matchesRunFilter(entry, { parentRunId: 'other' })).toBe(false);
  expect(matchesRunFilter(entry, { status: 'done' })).toBe(false);
});

test('metadata directory discovery ignores reserved entries and deletion preserves other run files', async () => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp('.artifacts/run-meta-');
  directories.push(dir);
  expect(await listRunDirectories(join(dir, 'missing'))).toEqual([]);
  await Promise.all(['run', '_requests', '.hidden'].map((name) => mkdir(join(dir, name))));
  const file = join(dir, 'run', 'meta.json');
  await writeFile(file, '{}');
  expect(await listRunDirectories(dir)).toEqual(['run']);
  expect(await removeRunMeta(file)).toBe(true);
  expect(await removeRunMeta(file)).toBe(false);
  await expect(listRunDirectories(`${dir}\0`)).rejects.toThrow();
  await expect(removeRunMeta(join(dir, 'run'))).rejects.toThrow();
});
