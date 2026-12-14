import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { distribution, readJson, type Distribution } from './manifest.ts';
import type { Registry } from './registry.ts';
import type { Archive } from './releases.ts';
import { channelOf, compare } from './versions.ts';

const checkEngines = (pnpm: string, engines: Distribution['engines']): void => {
  const minimum = (range: string): string => range.replace(/^>=/, '');
  if (
    compare(process.versions.node, minimum(engines.node)) < 0 ||
    compare(pnpm, minimum(engines.pnpm)) < 0
  ) {
    throw new Error(`Requires Node ${engines.node} and pnpm ${engines.pnpm}`);
  }
};

const packageManager = (home: string): string => {
  const privatePnpm = join(home, 'tools/pnpm');
  return existsSync(privatePnpm) ? privatePnpm : 'pnpm';
};

export const prerequisites = (cwd: string): string => {
  const pnpm = execFileSync(packageManager(cwd), ['--version'], { cwd, encoding: 'utf8' }).trim();
  checkEngines(pnpm, { node: '>=24.16.0', pnpm: '>=12.18.0' });
  return pnpm;
};

export const probe = (entry: string): Distribution => {
  const stdout = execFileSync(process.execPath, [entry, 'version', '--json'], {
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return distribution.parse(JSON.parse(stdout));
};

const unpack = (stage: string, archive: Archive, home: string): Distribution => {
  const pnpm = prerequisites(home);
  execFileSync(
    'tar',
    ['-xzf', '-', '--strip-components=1', '--no-same-owner', '--no-same-permissions'],
    { cwd: stage, input: archive.bytes },
  );
  const info = checkPackage(stage, archive, pnpm);
  renameSync(join(stage, 'distribution-lock.yaml'), join(stage, 'pnpm-lock.yaml'));
  execFileSync(
    packageManager(home),
    ['--ignore-workspace', 'install', '--frozen-lockfile', '--ignore-scripts', '--ignore-pnpmfile'],
    {
      cwd: stage,
      stdio: ['ignore', 2, 2],
    },
  );
  if (
    !existsSync(join(stage, 'docs-site/index.html')) ||
    probe(join(stage, 'packages/cli/bin/zf.mjs')).version !== info.version
  ) {
    throw new Error('Incomplete distribution');
  }
  return info;
};

const checkPackage = (root: string, archive: Archive, pnpm: string): Distribution => {
  const info = distribution.parse(readJson(join(root, 'distribution.json')));
  checkEngines(pnpm, info.engines);
  z.object({ name: z.literal('zedflow'), version: z.literal(info.version) }).parse(
    readJson(join(root, 'package.json')),
  );
  if (
    info.channel !== channelOf(info.version) ||
    (archive.expected && info.version !== archive.expected)
  ) {
    throw new Error('Distribution version or channel mismatch');
  }
  return info;
};

export const installArchive = (registry: Registry, archive: Archive): string => {
  const stage = mkdtempSync(join(registry.home, '.install-'));
  try {
    const { version } = unpack(stage, archive, registry.home);
    registry.add(version, stage, archive.sha256);
    return version;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
};

export const linkCheckout = (registry: Registry, directory: string): string => {
  if (registry.state.local) {
    throw new Error('Uninstall the existing local link first');
  }
  const root = realpathSync(directory);
  z.object({ name: z.literal('zedflow') }).parse(readJson(join(root, 'package.json')));
  if (probe(join(root, 'packages/cli/bin/zf.ts')).channel !== 'dev') {
    throw new Error('Expected a Zedflow checkout');
  }
  registry.state.local = root;
  return 'local';
};
