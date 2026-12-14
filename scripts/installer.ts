import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readJson } from '../packages/cli/src/distribution/manifest.ts';

export const checksum = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

const nativeIntegrity = (platform: string, pnpm: string): string => {
  const lock = readFileSync('pnpm-lock.yaml', 'utf8');
  const entry = lock.split(`  '@pnpm/exe.linux-${platform}@${pnpm}':\n`)[1];
  const hash = entry?.match(/^    resolution: \{integrity: sha512-([a-zA-Z0-9+/=]+)\}/)?.[1];
  if (!hash || Buffer.from(hash, 'base64').length !== 64) {
    throw new Error(`Missing pnpm pin: ${platform}`);
  }
  return Buffer.from(hash, 'base64').toString('hex');
};

export const installer = (output: string, version: string): void => {
  const metadata = z
    .object({ packageManager: z.string().regex(/^pnpm@\d+\.\d+\.\d+$/) })
    .parse(readJson('package.json'));
  const pnpm = metadata.packageManager.slice(5);
  let script = readFileSync('scripts/distribution/install.sh', 'utf8')
    .replaceAll('@VERSION@', version)
    .replaceAll('@PNPM@', pnpm)
    .replace('@LAUNCHER@', checksum(join(output, 'zf.mjs')))
    .replace('@ARCHIVE@', checksum(join(output, `zedflow-${version}.tgz`)));
  for (const platform of ['arm64', 'arm64-musl', 'x64', 'x64-musl']) {
    const token = platform.toUpperCase().replace('-', '_');
    script = script.replace(`@${token}@`, nativeIntegrity(platform, pnpm));
  }
  if (/@[A-Z0-9_]+@/.test(script)) {
    throw new Error('Unresolved installer variable');
  }
  writeFileSync(join(output, 'install.sh'), script);
};
