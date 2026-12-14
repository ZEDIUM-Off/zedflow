import { lstatSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const stat = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });

const declares = (root: string, entry: string): boolean => {
  const file = join(root, 'package.json');
  let pkg: unknown;
  try {
    pkg = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return false;
  }
  if (!pkg || typeof pkg !== 'object' || !('name' in pkg) || !('bin' in pkg)) {
    return false;
  }
  if (pkg.name !== '@zf/cli' && pkg.name !== 'zedflow') {
    return false;
  }
  return declaresBin(pkg.bin, root, entry);
};

const declaresBin = (bin: unknown, root: string, entry: string): boolean =>
  !!bin &&
  typeof bin === 'object' &&
  'zf' in bin &&
  typeof bin.zf === 'string' &&
  resolve(root, bin.zf) === entry;

// A pre-manager archive can itself occupy the default data directory.
export const archiveHome = (home: string): boolean => {
  const entry = join(home, 'packages/cli/bin/zf.mjs');
  return (
    stat(home)?.isDirectory() === true && stat(entry)?.isFile() === true && declares(home, entry)
  );
};

// Never execute an unknown zf, even to ask its version.
export const legacy = (path: string): boolean => {
  try {
    const entry = realpathSync(path);
    const root = dirname(dirname(entry));
    if (declares(root, entry) || declares(dirname(dirname(root)), entry)) {
      return true;
    }
    // pnpm generates a shell shim instead of a symlink for local package bins.
    const file = stat(entry);
    if (!file?.isFile() || file.size > 65536) {
      return false;
    }
    const shim = readFileSync(entry, 'utf8');
    return (
      shim.startsWith('#!') &&
      /(?:^|\n)\s*exec [^\n]*\/(?:zedflow\/packages\/cli|@zf\/cli)\/bin\/zf\.(?:mjs|ts)["'\s]/.test(
        shim,
      )
    );
  } catch {
    return false;
  }
};
