import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const IGNORED_DIRECTORIES = new Set(['node_modules', '.git']);

const collectFiles = async (rootDir: string, currentDir: string): Promise<readonly string[]> => {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const sorted = [...entries].sort((left, right) => left.name.localeCompare(right.name));
  const files: string[] = [];
  for (const entry of sorted) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name)) {
        files.push(...(await collectFiles(rootDir, join(currentDir, entry.name))));
      }
      continue;
    }
    if (entry.isFile()) {
      files.push(join(currentDir, entry.name));
    }
  }
  return files;
};

export const fingerprintFile = async (filePath: string): Promise<string> => {
  const bytes = await readFile(filePath);
  return createHash('sha256').update(bytes).digest('hex');
};

export const fingerprintDirectory = async (dirPath: string): Promise<string> => {
  const files = await collectFiles(dirPath, dirPath);
  const hash = createHash('sha256');
  for (const filePath of files) {
    const relPath = relative(dirPath, filePath).split('\\').join('/');
    const fileDigest = await fingerprintFile(filePath);
    hash.update(`${relPath}\0${fileDigest}\n`);
  }
  return hash.digest('hex');
};
