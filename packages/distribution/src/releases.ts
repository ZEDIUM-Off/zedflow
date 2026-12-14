import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import { channelOf, compare, select, version } from './versions.ts';

const repo = 'ZEDIUM-Off/zedflow';
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const release = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  assets: z.array(z.object({ name: z.string(), digest: z.string().nullable().optional() })),
});
export interface Archive {
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly expected?: string;
}
export interface Asset {
  readonly version: string;
  readonly sha256: string;
}
const filename = (v: string): string => `zedflow-${v}.tgz`;

const asset = (item: z.infer<typeof release>, v: string): Asset | undefined => {
  const archive = item.assets.find((a) => a.name === filename(v));
  if (!archive) {
    return undefined;
  }
  const hash = archive.digest?.match(/^sha256:([a-f0-9]{64})$/)?.[1];
  if (!hash) {
    return undefined;
  }
  return { version: v, sha256: hash };
};

export const assets = (input: unknown): Asset[] => {
  const found: Asset[] = [];
  for (const item of release.array().parse(input)) {
    const v = item.tag_name.slice(1);
    if (item.draft || !item.tag_name.startsWith('v') || !version.safeParse(v).success) {
      continue;
    }
    if (item.prerelease !== (channelOf(v) !== 'release')) {
      continue;
    }
    const entry = asset(item, v);
    if (entry) {
      found.push(entry);
    }
  }
  return found.sort((a, b) => compare(b.version, a.version));
};

const download = async (url: string): Promise<Response> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) {
    throw new Error(`GitHub returned HTTP ${response.status}: ${url}`);
  }
  return response;
};

export const catalog = async (): Promise<Asset[]> => {
  const found: Asset[] = [];
  for (let page = 1; ; page++) {
    const response = await download(
      `https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`,
    );
    found.push(...assets(await response.json()));
    if (!response.headers.get('link')?.includes('rel="next"')) {
      return found;
    }
  }
};

export const verify = (bytes: Buffer, sha256: string): Archive => {
  if (createHash('sha256').update(bytes).digest('hex') !== digest.parse(sha256)) {
    throw new Error('Zedflow archive checksum mismatch');
  }
  return { bytes, sha256 };
};

export const remoteArchive = async (target: string, entries: Asset[]): Promise<Archive> => {
  const v = select(
    entries.map((item) => item.version),
    target,
  );
  const entry = entries.find((item) => item.version === v);
  if (!entry) {
    throw new Error('Missing GitHub asset');
  }
  const response = await download(
    `https://github.com/${repo}/releases/download/v${v}/${filename(v)}`,
  );
  return { ...verify(Buffer.from(await response.arrayBuffer()), entry.sha256), expected: v };
};

export const localArchive = (file: string, checksum?: string): Archive => {
  const hash =
    checksum ??
    readFileSync(join(dirname(file), 'SHA256SUMS'), 'utf8')
      .split(/\r?\n/)
      .find((line) => line.slice(64) === `  ${basename(file)}`)
      ?.slice(0, 64);
  if (!hash) {
    throw new Error('Supply --sha256 or a matching SHA256SUMS entry');
  }
  return verify(readFileSync(file), hash);
};
