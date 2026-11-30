import { basename, dirname, isAbsolute, relative, resolve } from 'node:path';

export interface PackageManifestFilter {
  readonly machines?: readonly string[];
  readonly tools?: readonly string[];
  readonly actors?: readonly string[];
}

export const assertContainedPath = (root: string, entry: string): string => {
  if (entry.includes('\0')) {
    throw new Error(`Invalid package manifest path "${entry}"`);
  }
  const resolved = resolve(root, entry);
  const rel = relative(root, resolved);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Package manifest path "${entry}" escapes package root "${root}"`);
  }
  return resolved;
};

export const matchesManifestPattern = (
  root: string,
  manifestPath: string,
  rawPattern: string,
): boolean => {
  const normalized = rawPattern.trim().replace(/^\.\//, '').replace(/\/+$/, '');
  const relFile = relative(root, manifestPath).split('\\').join('/');
  const relDir = relative(root, dirname(manifestPath)).split('\\').join('/');
  const fileName = basename(manifestPath);
  const candidates = [
    relFile,
    relDir.length > 0 ? relDir : '.',
    basename(dirname(manifestPath)),
    fileName,
    fileName.replace(/\.zf\.json$/, ''),
  ];
  if (candidates.includes(normalized)) {
    return true;
  }
  if (!normalized.includes('*')) {
    return false;
  }
  const regexBody = normalized
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\0')
    .replace(/\*/g, '[^/]*')
    .replace(/\0/g, '.*');
  const regex = new RegExp(`^${regexBody}$`);
  return candidates.some((candidate) => regex.test(candidate));
};

export const applyManifestFilter = (
  root: string,
  paths: readonly string[],
  patterns?: readonly string[],
): readonly string[] => {
  const unique = [...new Set(paths)].sort((left, right) => left.localeCompare(right));
  if (patterns === undefined) {
    return unique;
  }
  if (patterns.length === 0) {
    return [];
  }
  const includes = patterns.filter((pattern) => !pattern.startsWith('!'));
  const excludes = patterns
    .filter((pattern) => pattern.startsWith('!'))
    .map((pattern) => pattern.slice(1));
  return unique.filter((manifestPath) => {
    const included =
      includes.length === 0 ||
      includes.some((pattern) => matchesManifestPattern(root, manifestPath, pattern));
    const excluded = excludes.some((pattern) =>
      matchesManifestPattern(root, manifestPath, pattern),
    );
    return included && !excluded;
  });
};
