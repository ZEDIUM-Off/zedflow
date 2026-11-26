import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { AtomicConfigWriter } from './writer.ts';

const tempDirs: string[] = [];

const makeDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-config-writer-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('AtomicConfigWriter', () => {
  test('creates parent directories and writes formatted JSON atomically', async () => {
    const dir = await makeDir();
    const target = join(dir, 'nested', 'settings.zf.json');
    const writer = new AtomicConfigWriter();
    await writer.writeJson(target, { thinking: 'low' });
    const raw = await readFile(target, 'utf8');
    expect(raw).toBe('{\n  "thinking": "low"\n}\n');
  });

  test('applies restrictive 0600 file permissions when requested', async () => {
    const dir = await makeDir();
    const target = join(dir, 'auth.json');
    const writer = new AtomicConfigWriter();
    await writer.writeJson(target, { secret: 'value' }, { mode: 0o600 });
    const info = await stat(target);
    expect(info.mode & 0o777).toBe(0o600);
  });
});
