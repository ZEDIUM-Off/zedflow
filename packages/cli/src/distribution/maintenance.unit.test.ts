import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { update } from './maintenance.ts';
import { Registry } from './registry.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});
test('check only compares the selected channel and never updates a local checkout', async () => {
  const root = join(process.cwd(), '.artifacts/tmp');
  mkdirSync(root, { recursive: true });
  const home = mkdtempSync(join(root, 'update-'));
  const source = ['0.3.1', '0.4.0-beta.1'].map((v) => ({
    tag_name: `v${v}`,
    prerelease: v.includes('-'),
    draft: false,
    assets: [{ name: `zedflow-${v}.tgz`, digest: `sha256:${'a'.repeat(64)}` }],
  }));
  const request = vi.fn(async () => Response.json(source));
  vi.stubGlobal('fetch', request);
  try {
    const registry = new Registry(home);
    registry.activate('local');
    await expect(update(registry, false)).rejects.toThrow('Git');
    expect(request).not.toHaveBeenCalled();
    registry.activate('0.3.0');
    await expect(update(registry, true)).resolves.toEqual({
      current: '0.3.0',
      latest: '0.3.1',
      available: true,
    });
    expect(registry.state.active).toBe('0.3.0');
    registry.activate('0.3.2');
    await expect(update(registry, false)).resolves.toMatchObject({ available: false });
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
