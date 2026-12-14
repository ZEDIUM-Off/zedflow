import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { describe, type Distribution } from '../packages/cli/src/distribution/manifest.ts';
import { PROTOCOL_VERSION } from '../packages/server/src/protocol.ts';

export const writeManifest = (stage: string): Distribution => {
  const info = describe(process.cwd(), PROTOCOL_VERSION);
  if (info.commit && execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()) {
    info.commit = null;
  }
  writeFileSync(join(stage, 'distribution.json'), JSON.stringify(info, null, 2) + '\n');
  return info;
};

export const releaseAssets = async (output: string, info: Distribution): Promise<void> => {
  const base = `zedflow-${info.version}`;
  const files = [`${base}.tgz`, `${base}.manifest.json`, 'zf.mjs'];
  writeFileSync(join(output, `${base}.manifest.json`), JSON.stringify(info, null, 2) + '\n');
  await build({
    entryPoints: ['packages/cli/bin/launcher.ts'],
    outfile: join(output, 'zf.mjs'),
    bundle: true,
    footer: {
      js: `/*
${['NOTICE', 'LICENSE', 'packages/cli/node_modules/zod/LICENSE'].map((path) => readFileSync(path, 'utf8')).join('\n')}
*/`,
    },
    format: 'esm',
    platform: 'node',
    target: 'node24',
  });
  const checks = files.map(
    (file) =>
      `${createHash('sha256')
        .update(readFileSync(join(output, file)))
        .digest('hex')}  ${file}\n`,
  );
  writeFileSync(join(output, 'SHA256SUMS'), checks.join(''));
};

export const refreshLock = (stage: string): void => {
  const root = process.cwd();
  execFileSync(
    'pnpm',
    [
      '--ignore-workspace',
      `--store-dir=${root}/.artifacts/pnpm-store`,
      `--config.cache-dir=${root}/.artifacts/pnpm-cache`,
      'install',
      '--offline',
      '--lockfile-only',
      '--ignore-scripts',
      '--ignore-pnpmfile',
    ],
    { cwd: stage, stdio: 'inherit' },
  );
  writeFileSync('scripts/distribution/pnpm-lock.yaml', readFileSync(join(stage, 'pnpm-lock.yaml')));
};
