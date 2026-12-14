import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { z } from 'zod';

export const checksum = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

const nativeIntegrity = (platform: string, pnpm: string): string => {
  const lock = readFileSync('pnpm-lock.yaml', 'utf8');
  const entry = lock.split(`  '@pnpm/exe.${platform}@${pnpm}':\n`)[1];
  const hash = entry?.match(/^    resolution: \{integrity: sha512-([a-zA-Z0-9+/=]+)\}/)?.[1];
  if (!hash || Buffer.from(hash, 'base64').length !== 64) {
    throw new Error(`Missing pnpm pin: ${platform}`);
  }
  return Buffer.from(hash, 'base64').toString('hex');
};

const activationScript = (): string => {
  const result = buildSync({
    entryPoints: ['packages/distribution/bin/activate.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node24',
  });
  const script = result.outputFiles[0]?.text;
  if (!script) {
    throw new Error('Missing installer activation script');
  }
  return script;
};

export const installer = (output: string, version: string): void => {
  const metadata = z
    .object({ packageManager: z.string().regex(/^pnpm@\d+\.\d+\.\d+$/) })
    .parse(JSON.parse(readFileSync('package.json', 'utf8')));
  const pnpm = metadata.packageManager.slice(5);
  let script = readFileSync('scripts/distribution/install.sh', 'utf8')
    .replace('@ACTIVATE@', activationScript)
    .replaceAll('@VERSION@', version)
    .replaceAll('@PNPM@', pnpm)
    .replace('@LAUNCHER@', checksum(join(output, 'zf.mjs')))
    .replace('@ARCHIVE@', checksum(join(output, `zedflow-${version}.tgz`)));
  for (const platform of [
    'linux-arm64',
    'linux-arm64-musl',
    'linux-x64',
    'linux-x64-musl',
    'darwin-arm64',
    'darwin-x64',
  ]) {
    const token = platform.toUpperCase().replaceAll('-', '_');
    script = script.replace(`@${token}@`, nativeIntegrity(platform, pnpm));
  }
  if (/@[A-Z0-9_]+@/.test(script)) {
    throw new Error('Unresolved installer variable');
  }
  writeFileSync(join(output, 'install.sh'), script);
};
