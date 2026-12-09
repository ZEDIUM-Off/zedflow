import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { loadFsEffects, repairFsEffects } from './fs-effects.ts';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test('loadFsEffects is read-only and repairFsEffects explicitly repairs torn UTF-8 tails', async () => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp('.artifacts/fs-effects-');
  directories.push(dir);
  const file = join(dir, 'effects.jsonl');
  const line = JSON.stringify({ kind: 'step', key: 'unicode', value: '你好🌍' });
  expect(await loadFsEffects(file)).toBeUndefined();
  await expect(repairFsEffects(file)).resolves.toBeUndefined();
  await writeFile(file, line);
  expect((await loadFsEffects(file))?.steps['unicode']).toBe('你好🌍');
  expect(await readFile(file, 'utf8')).toBe(line);
  await repairFsEffects(file);
  expect(await readFile(file, 'utf8')).toBe(`${line}\n`);
  await writeFile(file, `${line}\n{"broken":`);
  expect((await loadFsEffects(file))?.steps['unicode']).toBe('你好🌍');
  expect(await readFile(file, 'utf8')).toBe(`${line}\n{"broken":`);
  await repairFsEffects(file);
  expect(await readFile(file, 'utf8')).toBe(`${line}\n`);
  await writeFile(file, '{"broken":');
  expect(await loadFsEffects(file)).toEqual({ version: 1, entries: {}, steps: {} });
  expect(await readFile(file, 'utf8')).toBe('{"broken":');
  await repairFsEffects(file);
  expect(await readFile(file, 'utf8')).toBe('');
  await writeFile(file, '{"broken":\n');
  await expect(loadFsEffects(file)).rejects.toThrow(/Invalid effect journal/);
  await expect(repairFsEffects(file)).rejects.toThrow(/Invalid effect journal/);
  expect(await readFile(file, 'utf8')).toBe('{"broken":\n');
});
