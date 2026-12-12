import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { relative, resolve } from 'node:path';

export const socketDirectory = async (): Promise<{
  path: string;
  directory: string;
  cleanup: () => Promise<void>;
}> => {
  const root = resolve('.artifacts/tmp');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(`${root}/zcp-`);
  await chmod(directory, 0o700);
  const direct = `${directory}/s`;
  // Linux sockaddr_un is short; this alias still creates every test file under .artifacts/.
  const path =
    direct.length < 100
      ? direct
      : `/proc/${process.pid}/cwd/${relative(process.cwd(), directory)}/s`;
  return { path, directory, cleanup: () => rm(directory, { recursive: true, force: true }) };
};
