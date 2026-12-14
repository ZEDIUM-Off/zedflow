import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { channel, channelOf, version } from './versions.ts';

const component = z.object({
  name: z.string().startsWith('@zf/'),
  version,
});
const product = z.object({
  name: z.literal('zedflow'),
  version,
  license: z.string(),
  engines: z.object({ node: z.string(), pnpm: z.string() }),
});
export const distribution = product.extend({
  packages: z.record(component.shape.name, component.shape.version),
  protocols: z.object({ zcp: component.shape.version }),
  channel,
  commit: z
    .string()
    .regex(/^[a-f0-9]{40,64}$/)
    .nullable(),
});
export type Distribution = z.infer<typeof distribution>;
export const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));

const revision = (cwd: string): string | null => {
  if (!existsSync(join(cwd, '.git'))) {
    return null;
  }
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
};

const components = (root: string): Record<string, string> => {
  const files = globSync(['packages/*/package.json', 'packages/machines/*/package.json'], {
    cwd: root,
  });
  const packages: Record<string, string> = {};
  for (const file of files.sort()) {
    const item = component.parse(readJson(join(root, file)));
    if (Object.hasOwn(packages, item.name)) {
      throw new Error(`Duplicate component: ${item.name}`);
    }
    packages[item.name] = item.version;
  }
  return packages;
};

export const describe = (root: string, zcp: string, source = false): Distribution => {
  const manifest = join(root, 'distribution.json');
  if (source && existsSync(manifest)) {
    const installed = distribution.parse(readJson(manifest));
    if (installed.protocols.zcp !== zcp) {
      throw new Error('ZCP version mismatch');
    }
    return installed;
  }
  const pkg = product.parse(readJson(join(root, 'package.json')));
  return distribution.parse({
    ...pkg,
    packages: components(root),
    protocols: { zcp },
    commit: revision(root),
    channel: source ? 'dev' : channelOf(pkg.version),
  });
};
