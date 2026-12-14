import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { DistributionManager, type Distribution } from '@zf/distribution';

// Stand in for a checkout that implements only the version probe, without a Zedflow runtime.
const fakeCheckout = (directory: string): string => {
  const root = join(directory, 'checkout');
  const bin = join(root, 'packages/cli/bin');
  mkdirSync(bin, { recursive: true });
  const info: Distribution = {
    name: 'zedflow',
    license: 'Apache-2.0',
    version: '0.3.0',
    channel: 'dev',
    commit: null,
    protocols: { zcp: '0.2.0' },
    packages: { '@zf/distribution': '0.1.0' },
    engines: { node: '>=24.16.0', pnpm: '>=12.18.0' },
  };
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: info.name, type: 'module' }));
  writeFileSync(join(bin, 'zf.ts'), `console.log(JSON.stringify(${JSON.stringify(info)}));`);
  return root;
};

test('independent hosts can link, select and forget a checkout through the package API', async () => {
  const root = join(process.cwd(), '.artifacts/tmp');
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, 'distribution-'));
  try {
    const checkout = fakeCheckout(directory);
    const first = new DistributionManager(join(directory, 'first'));
    const second = new DistributionManager(join(directory, 'second'));
    expect(await first.install({ checkout })).toBe('local');
    expect(await second.versions()).toEqual([]);
    await second.install({ checkout });
    expect(await first.use('local')).toEqual({ active: 'local', version: '0.3.0' });
    const reopened = new DistributionManager(first.home);
    expect(await reopened.versions({ channel: 'dev' })).toEqual([
      { id: 'local', channel: 'dev', active: true },
    ]);
    await expect(reopened.uninstall('local')).rejects.toThrow('active');
    await expect(reopened.update({ check: true })).rejects.toThrow('Git');
    await second.uninstall('local');
    expect(await second.versions()).toEqual([]);
    expect(existsSync(checkout)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
