import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const MAX_SKILL_BYTES = 64 * 1024;
const MAX_ENTRIES = 1024;
const MAX_DEPTH = 16;

export const assertWithin = (base: string, path: string): void => {
  const part = relative(base, path);
  if (part === '..' || part.startsWith(`..${sep}`) || isAbsolute(part)) {
    throw new Error('Skill path escapes its base directory');
  }
};

export const assertNoSymlink = (path: string): void => {
  const absolute = resolve(path);
  if (realpathSync(absolute) !== absolute) {
    throw new Error('Skill symlinks are not supported');
  }
};

export const readBounded = (path: string): string => {
  assertNoSymlink(path);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_SKILL_BYTES) {
      throw new Error(`Skill file must be regular and at most ${MAX_SKILL_BYTES} bytes`);
    }
    const buffer = Buffer.alloc(MAX_SKILL_BYTES + 1);
    const size = readSync(fd, buffer, 0, buffer.length, 0);
    if (size > MAX_SKILL_BYTES) {
      throw new Error('Skill file exceeds output limit');
    }
    return buffer.subarray(0, size).toString('utf8');
  } finally {
    closeSync(fd);
  }
};

const visit = (dir: string, files: string[], budget: { entries: number }, depth: number): void => {
  if (depth > MAX_DEPTH) {
    throw new Error('Skill directory exceeds depth limit');
  }
  for (const name of readdirSync(dir).sort()) {
    budget.entries += 1;
    if (budget.entries > MAX_ENTRIES) {
      throw new Error('Skill directory exceeds entry limit');
    }
    visitEntry(join(dir, name), files, budget, depth);
  }
};

const visitEntry = (
  path: string,
  files: string[],
  budget: { entries: number },
  depth: number,
): void => {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    throw new Error('Skill symlinks are not supported');
  }
  if (stat.isDirectory()) {
    visit(path, files, budget, depth + 1);
  } else if (stat.isFile()) {
    files.push(path);
  } else {
    throw new Error('Skill resources must be regular files');
  }
};

export const scanFiles = (base: string): readonly string[] => {
  assertNoSymlink(base);
  const files: string[] = [];
  visit(base, files, { entries: 0 }, 0);
  if (Buffer.byteLength(files.map((file) => relative(base, file)).join('\n')) > MAX_SKILL_BYTES) {
    throw new Error('Skill file list exceeds output limit');
  }
  return files;
};
