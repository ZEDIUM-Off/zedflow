import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { type GitPackageSource, isGitPackageInput, parseGitSource } from './git-source.ts';

export type { GitPackageSource };

export interface NpmPackageSource {
  readonly type: 'npm';
  readonly raw: string;
  readonly spec: string;
  readonly name: string;
  readonly version?: string;
  readonly pinned: boolean;
}

export interface LocalPackageSource {
  readonly type: 'local';
  readonly raw: string;
  readonly path: string;
}

export type ParsedPackageSource = NpmPackageSource | GitPackageSource | LocalPackageSource;

const NPM_NAME_PATTERN = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const INVALID_NPM_CHARS = /(\.\.|\\|\0|\s)/;

const isLocalSourceInput = (value: string): boolean =>
  value === '.' ||
  value === '..' ||
  value === '~' ||
  value.startsWith('./') ||
  value.startsWith('../') ||
  value.startsWith('/') ||
  value.startsWith('~/');

const parseLocalSource = (raw: string): LocalPackageSource => {
  if (raw.includes('\0')) {
    throw new Error(`Invalid local package path "${raw}"`);
  }
  if (raw === '~') {
    return { type: 'local', raw, path: homedir() };
  }
  const path = raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw;
  return { type: 'local', raw, path };
};

const findNpmVersionIndex = (spec: string, raw: string): number => {
  if (spec.length === 0 || INVALID_NPM_CHARS.test(spec)) {
    throw new Error(`Invalid npm package source "${raw}"`);
  }
  if (!spec.startsWith('@')) {
    return spec.indexOf('@');
  }
  const slashIndex = spec.indexOf('/');
  if (slashIndex <= 1) {
    throw new Error(`Invalid scoped npm package source "${raw}"`);
  }
  return spec.indexOf('@', slashIndex + 1);
};

const parseNpmSource = (raw: string, spec: string): NpmPackageSource => {
  const atIndex = findNpmVersionIndex(spec, raw);
  const name = atIndex === -1 ? spec : spec.slice(0, atIndex);
  const version = atIndex === -1 ? undefined : spec.slice(atIndex + 1);
  if (!NPM_NAME_PATTERN.test(name) || version === '') {
    throw new Error(`Invalid npm package source "${raw}"`);
  }
  return {
    type: 'npm',
    raw,
    spec,
    name,
    ...(version !== undefined ? { version } : {}),
    pinned: version !== undefined,
  };
};

export const parsePackageSource = (raw: string): ParsedPackageSource => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error('Package source cannot be empty');
  }
  if (trimmed.startsWith('npm:')) {
    return parseNpmSource(trimmed, trimmed.slice(4));
  }
  if (isLocalSourceInput(trimmed)) {
    return parseLocalSource(trimmed);
  }
  if (trimmed.startsWith('git:') && !trimmed.startsWith('git://')) {
    return parseGitSource(trimmed, trimmed.slice(4));
  }
  if (isGitPackageInput(trimmed)) {
    return parseGitSource(trimmed, trimmed);
  }
  return parseNpmSource(trimmed, trimmed);
};

export const canonicalPackageKey = (parsed: ParsedPackageSource, baseDir?: string): string => {
  if (parsed.type === 'npm') {
    return `npm:${parsed.name}`;
  }
  if (parsed.type === 'git') {
    return `git:${parsed.host}/${parsed.path}`;
  }
  return `local:${resolve(baseDir ?? process.cwd(), parsed.path)}`;
};
