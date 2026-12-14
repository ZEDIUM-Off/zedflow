import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vite-plus/test';
import { Registry } from './registry.ts';

const root = join(process.cwd(), '.artifacts/tmp');
const dirs: string[] = [];
const create = () => {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'registry-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const path of dirs.splice(0)) {
    rmSync(path, { recursive: true, force: true });
  }
});
test('failed updates preserve the active installation and leave a retryable destination', async () => {
  const home = create();
  await Registry.change(home, async (r) => {
    r.add('0.3.0', create(), 'a'.repeat(64));
    r.activate('0.3.0');
  });
  await expect(
    Registry.change(home, async (r) => {
      r.add('0.3.1', create(), 'b'.repeat(64));
      r.activate('0.3.1');
      throw new Error('incomplete');
    }),
  ).rejects.toThrow('incomplete');
  const r = new Registry(home);
  expect(r.state.active).toBe('0.3.0');
  expect(existsSync(r.folder('0.3.1'))).toBe(false);
  expect(() => r.remove('0.3.0')).toThrow('active');
  expect(() => r.remove('../outside')).toThrow('Not installed');
});
test('serializes competing writes and refuses symlinked version roots', async () => {
  const home = create();
  await Registry.change(home, async () => {
    await expect(Registry.change(home, async () => {})).rejects.toThrow('Installation locked');
  });
  symlinkSync(create(), join(home, 'versions'));
  expect(() => new Registry(home).folder('0.3.0')).toThrow('linked');
});
