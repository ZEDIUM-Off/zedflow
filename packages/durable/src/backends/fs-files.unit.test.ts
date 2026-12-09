import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { hasErrorCode, hasFile, readRunsDir } from './fs-files.ts';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test('fs-files distinguishes missing paths, directories and files', async () => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp('.artifacts/fs-files-');
  directories.push(dir);
  expect(await readRunsDir(join(dir, 'missing'))).toEqual([]);
  expect(await hasFile(join(dir, 'missing'))).toBe(false);
  await writeFile(join(dir, 'file'), 'data');
  expect(await hasFile(join(dir, 'file'))).toBe(true);
  expect((await readRunsDir(dir)).map((entry) => entry.name)).toEqual(['file']);
  await expect(readRunsDir(join(dir, 'file'))).rejects.toThrow();
  await expect(hasFile(`${dir}\0`)).rejects.toThrow();
  expect(hasErrorCode({ code: 'ENOENT' }, 'ENOENT')).toBe(true);
  expect(hasErrorCode(null, 'ENOENT')).toBe(false);
});
