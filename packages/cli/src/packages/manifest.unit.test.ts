import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { discoverPackageManifests } from './manifest.ts';

const dirs: string[] = [];

const createTempPkg = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-pkg-manifest-'));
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

describe('discoverPackageManifests', () => {
  test('uses convention fallback for root manifests and machines/tools directories', async () => {
    const root = await createTempPkg();
    await writeFile(join(root, 'machine.zf.json'), '{}', 'utf8');
    await writeFile(join(root, 'tool.zf.json'), '{}', 'utf8');
    await mkdir(join(root, 'machines', 'reviewer'), { recursive: true });
    await writeFile(join(root, 'machines', 'reviewer', 'machine.zf.json'), '{}', 'utf8');
    await mkdir(join(root, 'tools', 'linter'), { recursive: true });
    await writeFile(join(root, 'tools', 'linter', 'tool.zf.json'), '{}', 'utf8');
    await writeFile(join(root, 'tools', 'helper.zf.json'), '{}', 'utf8');

    const result = await discoverPackageManifests(root);
    expect(result.packageRoot).toBe(root);
    expect(result.machineManifests).toEqual([
      join(root, 'machine.zf.json'),
      join(root, 'machines', 'reviewer', 'machine.zf.json'),
    ]);
    expect(result.toolManifests).toEqual([
      join(root, 'tool.zf.json'),
      join(root, 'tools', 'helper.zf.json'),
      join(root, 'tools', 'linter', 'tool.zf.json'),
    ]);
  });

  test('reads package.json zedflow config with direct paths, directories, and globs', async () => {
    const root = await createTempPkg();
    await mkdir(join(root, 'flows', 'alpha'), { recursive: true });
    await mkdir(join(root, 'flows', 'beta'), { recursive: true });
    await mkdir(join(root, 'custom-tools'), { recursive: true });
    await writeFile(join(root, 'flows', 'alpha', 'machine.zf.json'), '{}', 'utf8');
    await writeFile(join(root, 'flows', 'beta', 'machine.zf.json'), '{}', 'utf8');
    await writeFile(join(root, 'custom-tools', 'inspect.zf.json'), '{}', 'utf8');
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({
        name: '@acme/pack',
        zedflow: {
          machines: ['./flows/*'],
          tools: ['./custom-tools/inspect.zf.json'],
        },
      }),
      'utf8',
    );

    const discovered = await discoverPackageManifests(root);
    expect(discovered.packageName).toBe('@acme/pack');
    expect(discovered.machineManifests).toEqual([
      join(root, 'flows', 'alpha', 'machine.zf.json'),
      join(root, 'flows', 'beta', 'machine.zf.json'),
    ]);
    expect(discovered.toolManifests).toEqual([join(root, 'custom-tools', 'inspect.zf.json')]);

    const filtered = await discoverPackageManifests(root, { machines: ['!beta'], tools: [] });
    expect(filtered.machineManifests).toEqual([join(root, 'flows', 'alpha', 'machine.zf.json')]);
    expect(filtered.toolManifests).toEqual([]);
  });

  test('rejects package.json zedflow entries that escape packageRoot', async () => {
    const root = await createTempPkg();
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({
        name: '@acme/evil',
        zedflow: { machines: ['../outside'] },
      }),
      'utf8',
    );

    await expect(discoverPackageManifests(root)).rejects.toThrow(/escapes package root/);
  });
});
