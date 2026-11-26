import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { fingerprintDirectory, fingerprintFile } from './fingerprint.ts';

const dirs: string[] = [];

const makeTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-fp-'));
  dirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('fingerprint helpers', () => {
  test('computes deterministic SHA-256 hashes for files and directories', async () => {
    const dir = await makeTempDir();
    const fileA = join(dir, 'a.txt');
    const fileB = join(dir, 'sub', 'b.txt');
    await mkdir(join(dir, 'sub'), { recursive: true });
    await mkdir(join(dir, 'node_modules'), { recursive: true });
    await writeFile(fileA, 'alpha', 'utf8');
    await writeFile(fileB, 'beta', 'utf8');
    await writeFile(join(dir, 'node_modules', 'ignored.txt'), 'ignored', 'utf8');

    const fileHash1 = await fingerprintFile(fileA);
    const fileHash2 = await fingerprintFile(fileA);
    expect(fileHash1).toMatch(/^[a-f0-9]{64}$/);
    expect(fileHash1).toBe(fileHash2);

    const dirHash1 = await fingerprintDirectory(dir);
    await writeFile(join(dir, 'node_modules', 'ignored.txt'), 'changed-ignored', 'utf8');
    const dirHash2 = await fingerprintDirectory(dir);
    expect(dirHash1).toBe(dirHash2);

    await writeFile(fileB, 'beta-updated', 'utf8');
    const dirHash3 = await fingerprintDirectory(dir);
    expect(dirHash3).not.toBe(dirHash1);
  });
});
