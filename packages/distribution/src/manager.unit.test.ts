import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { DistributionManager } from './manager.ts';

test('inspection leaves an empty installation home untouched', async () => {
  const root = join(process.cwd(), '.artifacts/tmp');
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, 'inspect-'));
  try {
    const home = join(directory, 'empty');
    const manager = new DistributionManager(home);
    expect(await manager.versions()).toEqual([]);
    expect(manager.doctor()).toMatchObject({ home, active: 'none' });
    expect(existsSync(home)).toBe(false);
    expect(() => new DistributionManager('relative')).toThrow('absolute');
    await expect(manager.rollback()).rejects.toThrow('No previous');
    await expect(manager.use('../outside')).rejects.toThrow('No matching');
    expect(await manager.versions()).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
