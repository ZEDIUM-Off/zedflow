import { constants, lstatSync, realpathSync, type Stats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';

export type ParsedRequestPath =
  | { readonly ok: true; readonly candidates: readonly (readonly string[])[] }
  | { readonly ok: false; readonly status: 400 | 403 };

export type ConfinedFileRead =
  | {
      readonly kind: 'ok';
      readonly contentType: string;
      readonly size: number;
      readonly body: Buffer | undefined;
    }
  | { readonly kind: 'missing' }
  | { readonly kind: 'forbidden' };

type WalkResult =
  | { readonly kind: 'file'; readonly filePath: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'forbidden' };

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

export const hasControlChar = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
};

export const mimeTypeFor = (filePath: string): string => {
  const ext = extname(filePath).toLowerCase();
  const matched = Object.hasOwn(MIME_TYPES, ext) ? MIME_TYPES[ext] : undefined;
  return matched ?? 'application/octet-stream';
};

const isErrno = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === code;

const classifyStat = (stat: Stats, isLast: boolean): 'continue' | 'missing' | 'forbidden' => {
  if (stat.isSymbolicLink()) {
    return 'forbidden';
  }
  const matchesKind = isLast ? stat.isFile() : stat.isDirectory();
  return matchesKind ? 'continue' : 'missing';
};

export const hasConfinedRegularFileSync = (siteRoot: string, relativePath: string): boolean => {
  try {
    let current = siteRoot;
    const segments = relativePath.split('/');
    for (let index = 0; index < segments.length; index += 1) {
      current = join(current, segments[index] ?? '');
      if (classifyStat(lstatSync(current), index === segments.length - 1) !== 'continue') {
        return false;
      }
    }
    return realpathSync(current).startsWith(`${siteRoot}${sep}`);
  } catch {
    return false;
  }
};

const buildCandidates = (
  segments: readonly string[],
  trailingSlash: boolean,
): readonly (readonly string[])[] => {
  if (segments.length === 0) {
    return [['index.html']];
  }
  if (trailingSlash) {
    return [[...segments, 'index.html']];
  }
  const last = segments[segments.length - 1] ?? '';
  if (extname(last) !== '') {
    return [segments];
  }
  return [segments, [...segments.slice(0, -1), `${last}.html`], [...segments, 'index.html']];
};

const decodePathname = (rawUrl: string | undefined): string | undefined => {
  if (rawUrl === undefined || !rawUrl.startsWith('/')) {
    return undefined;
  }
  const queryIndex = rawUrl.indexOf('?');
  const rawPath = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
  try {
    const decoded = decodeURIComponent(rawPath);
    const invalid = hasControlChar(decoded) || decoded.includes('\\') || decoded.includes('//');
    return invalid ? undefined : decoded;
  } catch {
    return undefined;
  }
};

export const parseRequestPath = (rawUrl: string | undefined): ParsedRequestPath => {
  const decoded = decodePathname(rawUrl);
  if (decoded === undefined) {
    return { ok: false, status: 400 };
  }
  const trailingSlash = decoded.endsWith('/');
  const trimmed = decoded.slice(1, trailingSlash ? -1 : undefined);
  const segments = trimmed.length === 0 ? [] : trimmed.split('/');
  if (segments.some((segment) => segment.startsWith('.'))) {
    return { ok: false, status: 403 };
  }
  return { ok: true, candidates: buildCandidates(segments, trailingSlash) };
};

export class ConfinedSiteStore {
  readonly #siteRoot: string;

  public constructor(siteRoot: string) {
    this.#siteRoot = realpathSync(siteRoot);
  }

  public get siteRoot(): string {
    return this.#siteRoot;
  }

  public async readFirst(
    candidates: readonly (readonly string[])[],
    includeBody: boolean,
  ): Promise<ConfinedFileRead> {
    for (const segments of candidates) {
      const result = await this.readSegments(segments, includeBody);
      if (result.kind !== 'missing') {
        return result;
      }
    }
    return { kind: 'missing' };
  }

  public async readSegments(
    segments: readonly string[],
    includeBody: boolean,
  ): Promise<ConfinedFileRead> {
    const walked = await this.#walk(segments);
    if (walked.kind !== 'file') {
      return walked;
    }
    return this.#openAndRead(walked.filePath, includeBody);
  }

  async #walk(segments: readonly string[]): Promise<WalkResult> {
    let current = this.#siteRoot;
    for (let index = 0; index < segments.length; index += 1) {
      current = join(current, segments[index] ?? '');
      const check = await this.#checkSegment(current, index === segments.length - 1);
      if (check !== 'continue') {
        return check;
      }
    }
    const resolved = await realpath(current);
    return resolved.startsWith(`${this.#siteRoot}${sep}`)
      ? { kind: 'file', filePath: resolved }
      : { kind: 'forbidden' };
  }

  async #checkSegment(target: string, isLast: boolean): Promise<'continue' | WalkResult> {
    try {
      const status = classifyStat(await lstat(target), isLast);
      return status === 'continue' ? 'continue' : { kind: status };
    } catch (error: unknown) {
      const missing = isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR');
      return { kind: missing ? 'missing' : 'forbidden' };
    }
  }

  async #openAndRead(filePath: string, includeBody: boolean): Promise<ConfinedFileRead> {
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
    try {
      const handle = await open(filePath, flags);
      try {
        return await this.#readHandle(handle, filePath, includeBody);
      } finally {
        await handle.close();
      }
    } catch (error: unknown) {
      return { kind: isErrno(error, 'ELOOP') ? 'forbidden' : 'missing' };
    }
  }

  async #readHandle(
    handle: Awaited<ReturnType<typeof open>>,
    filePath: string,
    includeBody: boolean,
  ): Promise<ConfinedFileRead> {
    const info = await handle.stat();
    if (!info.isFile()) {
      return { kind: 'missing' };
    }
    const body = includeBody ? await handle.readFile() : undefined;
    return { kind: 'ok', contentType: mimeTypeFor(filePath), size: info.size, body };
  }
}
