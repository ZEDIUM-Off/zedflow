import { access, readdir } from 'node:fs/promises';

export const hasErrorCode = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === code;

export const hasFile = async (filePath: string): Promise<boolean> => {
  try {
    await access(filePath);
    return true;
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return false;
    }
    throw error;
  }
};

export const readRunsDir = async (
  runsDir: string,
): Promise<readonly { readonly name: string; readonly isDirectory: () => boolean }[]> => {
  try {
    return await readdir(runsDir, { withFileTypes: true });
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return [];
    }
    throw error;
  }
};
