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
  exports: z.unknown().optional(),
});
const readManifest = (file: string): z.infer<typeof manifest> =>
  manifest.parse(JSON.parse(readFileSync(file, 'utf8')));

const workspaces = [...globSync(['packages/*/package.json', 'packages/machines/*/package.json'])];

// Package public entry points together so configuration imports and the host share runtime identity.
const entryPoints = (): { sources: Record<string, string>; aliases: Record<string, string> } => {
  const sources: Record<string, string> = { zf: 'packages/cli/bin/zf.ts' };
  const aliases: Record<string, string> = {};
  for (const file of workspaces) {
    const pkg = readManifest(file);
    for (const [subpath, source] of Object.entries(
      z.record(z.string(), z.string()).parse(pkg.exports),
    )) {
      const specifier = pkg.name + subpath.slice(1);
      const key = specifier.slice(4).replaceAll('/', '--');
      if (Object.hasOwn(sources, key)) {
        throw new Error(`Duplicate entry point: ${key}`);
      }
      sources[key] = join(dirname(file), source);
      aliases[specifier] = `./${key}.mjs`;
    }
  }
  return { sources, aliases };
};

// Pin each direct external to the version resolved by the worktree bootstrap.
const externals = (): Record<string, string> => {
  const versions = new Map<string, string>();
  for (const file of workspaces) {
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
const bin = 'packages/cli/bin';
const { sources, aliases } = entryPoints();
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
      bin: { zf: `${bin}/zf.mjs` },
      dependencies,
    },
    null,
    2,
  ),
);
installResources(stage);
await build({
  entryPoints: sources,
  outdir: join(stage, bin),
  outExtension: { '.js': '.mjs' },
  splitting: true,
  define: { __ZF_CLI_MODULES__: JSON.stringify(aliases) },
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
