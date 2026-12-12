import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  globSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { z } from 'zod';

const manifest = z.object({
  name: z.string(),
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).optional(),
});
const readManifest = (file: string): z.infer<typeof manifest> =>
  manifest.parse(JSON.parse(readFileSync(file, 'utf8')));

// Pin each direct external to the version resolved by the worktree bootstrap.
const externals = (): Record<string, string> => {
  const versions = new Map<string, string>();
  for (const file of globSync(['packages/*/package.json', 'packages/machines/*/package.json'])) {
    for (const name of Object.keys(readManifest(file).dependencies ?? {})) {
      if (name.startsWith('@zf/')) {
        continue;
      }
      const { version } = readManifest(join(dirname(file), 'node_modules', name, 'package.json'));
      if (versions.has(name) && versions.get(name) !== version) {
        throw new Error(`Conflicting CLI runtime versions for ${name}`);
      }
      versions.set(name, version);
    }
  }
  return Object.fromEntries(versions);
};

const installResources = (stage: string): void => {
  for (const file of globSync([
    'LICENSE',
    'README.md',
    'docs/index.md',
    'docs/domains/**/*.md',
    'skills/*/SKILL.md',
    'skills/*/recipes/*.ts',
    'skills/*/recipes/tsconfig.json',
  ])) {
    if (!lstatSync(file).isFile()) {
      throw new Error(`Expected a regular resource: ${file}`);
    }
    const target = join(stage, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
  }
};

const output = resolve('.artifacts/cli');
mkdirSync(output, { recursive: true });
const stage = mkdtempSync(join(output, 'package-'));
const entry = 'packages/cli/bin/zf.mjs';
const dependencies = externals();
const { name, version } = readManifest('package.json');
writeFileSync(
  join(stage, 'package.json'),
  JSON.stringify(
    {
      name,
      version,
      private: true,
      type: 'module',
      bin: { zf: entry },
      dependencies,
    },
    null,
    2,
  ),
);
installResources(stage);
await build({
  entryPoints: ['packages/cli/bin/zf.ts'],
  outfile: join(stage, entry),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: Object.keys(dependencies),
});
execFileSync('pnpm', ['--ignore-workspace', 'pack', '--pack-destination', output], {
  cwd: stage,
  stdio: 'inherit',
});
