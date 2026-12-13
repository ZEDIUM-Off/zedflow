import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import type { AuthContext } from '@earendil-works/pi-ai';

const isTildePath = (path: string): boolean =>
  path === '~' || path.startsWith('~/') || path.startsWith('~\\');

const resolveAuthPath = (
  path: string,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined => {
  if (!isTildePath(path)) {
    return path;
  }
  const home = env === process.env ? homedir() : env['HOME']?.trim() || env['USERPROFILE']?.trim();
  return home && home.length > 0 ? `${home}${path.slice(1)}` : undefined;
};

/** Isolate Pi provider environment and file auth checks to the host's explicit environment. */
export const createHostAuthContext = (
  env: Readonly<Record<string, string | undefined>>,
): AuthContext => ({
  env: async (name) => {
    const value = env[name];
    return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
  },
  fileExists: async (path) => {
    const resolved = resolveAuthPath(path, env);
    if (resolved === undefined) {
      return false;
    }
    try {
      await access(resolved);
      return true;
    } catch {
      return false;
    }
  },
});
