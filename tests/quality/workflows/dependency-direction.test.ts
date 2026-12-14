import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';

const expectedPackageDependencies: Record<string, readonly string[]> = {
  // Layer 1 (zero XState)
  client: [],
  distribution: ['zod'],
  server: ['@zf/client', 'zod'],
  tui: ['@zf/client', '@earendil-works/pi-coding-agent', '@earendil-works/pi-tui'],
  config: ['zod'],
  ai: ['@earendil-works/pi-ai', '@zf/config', 'proper-lockfile'],
  tools: [
    '@earendil-works/pi-ai',
    '@earendil-works/pi-codemode',
    '@earendil-works/pi-coding-agent',
    '@zf/config',
    'typescript',
    'zod',
  ],
  // Layer 2 (XState v6)
  kit: [
    '@zf/client',
    '@earendil-works/pi-agent-core',
    '@toon-format/toon',
    '@xstate/store',
    'd3-dsv',
    'esbuild',
    '@zf/ai',
    '@zf/config',
    '@zf/tools',
    'xstate',
    'zod',
  ],
  durable: ['@zf/config', 'proper-lockfile', 'xstate'],
  // Layer 3 (CLI centralizer)
  cli: [
    '@zf/distribution',
    '@zf/server',
    '@zf/tui',
    '@zf/client',
    '@statelyai/graph',
    '@zf/ai',
    '@zf/config',
    '@zf/durable',
    '@zf/kit',
    '@zf/machines',
    '@zf/tools',
    'xstate',
    'zod',
  ],
  // Layer 4 (built-in machines)
  machines: ['@zf/zf-agent'],
  'machines/zf-agent': [
    '@zf/ai',
    '@zf/client',
    '@zf/config',
    '@zf/kit',
    '@zf/tools',
    'xstate',
    'zod',
  ],
};

const listPackagePaths = async (): Promise<string[]> => {
  const top = await readdir('packages', { withFileTypes: true });
  const paths: string[] = [];
  for (const entry of top) {
    if (entry.isDirectory() && existsSync(join('packages', entry.name, 'package.json'))) {
      paths.push(entry.name);
    }
  }
  const machines = await readdir(join('packages', 'machines'), { withFileTypes: true });
  for (const entry of machines) {
    const nested = join('machines', entry.name);
    if (entry.isDirectory() && existsSync(join('packages', nested, 'package.json'))) {
      paths.push(nested);
    }
  }
  return paths.sort();
};

const readDependencyNames = async (name: string): Promise<string[]> => {
  const parsed: unknown = JSON.parse(
    await readFile(join('packages', name, 'package.json'), 'utf8'),
  );
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('dependencies' in parsed) ||
    !parsed.dependencies ||
    typeof parsed.dependencies !== 'object'
  ) {
    throw new Error(`Invalid package manifest: packages/${name}/package.json`);
  }
  return Object.keys(parsed.dependencies);
};

test('the Stately SDK stays banned and package dependencies preserve the v2 4-layer DAG', async () => {
  const root: unknown = JSON.parse(await readFile('package.json', 'utf8'));
  expect(root).toHaveProperty('dependencies', { '@zf/cli': 'workspace:*' });
  expect(root).toMatchObject({
    packageManager: 'pnpm@12.18.0',
    devDependencies: {
      '@statelyai/graph': '2.7.1',
      'vite-plus': '1.6.0',
      xstate: '6.0.0-beta.11',
      zod: '4.6.7',
      '@zf/ai': 'workspace:*',
      '@zf/config': 'workspace:*',
      '@zf/distribution': 'workspace:*',
      '@zf/durable': 'workspace:*',
      '@zf/kit': 'workspace:*',
      '@zf/machines': 'workspace:*',
      '@zf/tools': 'workspace:*',
    },
  });
  expect(JSON.stringify(root)).not.toContain('@statelyai/sdk');
  const packagePaths = await listPackagePaths();
  expect(packagePaths).toEqual(Object.keys(expectedPackageDependencies).sort());
  for (const [name, dependencies] of Object.entries(expectedPackageDependencies)) {
    const names = await readDependencyNames(name);
    expect(names.sort(), name).toEqual([...dependencies].sort());
    const manifest = await readFile(join('packages', name, 'package.json'), 'utf8');
    expect(manifest.includes('@statelyai/sdk'), name).toBe(false);
  }
});

test('the launcher and distribution API build without the CLI, runtime or XState', async () => {
  const result = await build({
    entryPoints: ['packages/distribution/bin/launcher.ts', 'packages/distribution/src/index.ts'],
    bundle: true,
    external: ['zod'],
    format: 'esm',
    platform: 'node',
    outdir: '.artifacts/distribution-check',
    metafile: true,
    write: false,
  });
  for (const path of Object.keys(result.metafile.inputs)) {
    expect(path).toMatch(/^packages\/distribution\//);
  }
});
