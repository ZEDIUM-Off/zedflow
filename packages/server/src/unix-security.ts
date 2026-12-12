import { lstat } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';

/** A private owner-only directory prevents socket discovery/replacement by other users. */
export const checkPrivateDirectory = async (path: string): Promise<void> => {
  if (!isAbsolute(path) || path.includes('\0')) {
    throw new Error('Socket path must be absolute');
  }
  const parent = await lstat(dirname(path));
  if (!parent.isDirectory() || parent.uid !== process.getuid?.() || (parent.mode & 0o077) !== 0) {
    throw new Error('Socket parent must be an owner-only directory');
  }
};
export const checkPrivateSocket = async (path: string): Promise<void> => {
  await checkPrivateDirectory(path);
  const socket = await lstat(path);
  if (!socket.isSocket() || socket.uid !== process.getuid?.() || (socket.mode & 0o077) !== 0) {
    throw new Error('Expected an owner-only Unix socket');
  }
};
