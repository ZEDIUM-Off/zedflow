import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { PassThrough } from 'node:stream';
import { connectStreams, serveStreams } from '@zf/server';
import type { ZedflowClient } from '@zf/client';
import { onTestFinished } from 'vite-plus/test';

interface TestProject {
  cwd: string;
  globalDir: string;
  socket: string;
  env: Record<string, string>;
}
export const project = async (source?: string): Promise<TestProject> => {
  const cwd = await mkdtemp(resolve('.artifacts', 'zcp-'));
  onTestFinished(() => rm(cwd, { recursive: true, force: true }));
  const globalDir = join(cwd, 'home');
  await mkdir(join(cwd, '.zedflow'));
  await mkdir(globalDir);
  if (source) {
    await writeFile(join(cwd, 'zedflow.config.ts'), source);
  }
  const socket =
    process.platform === 'linux'
      ? `/proc/${process.pid}/cwd/${relative(process.cwd(), cwd)}/s`
      : join(cwd, 's');
  return { cwd, globalDir, socket, env: {} };
};

export const peer = async (host: ZedflowClient): ReturnType<typeof connectStreams> => {
  const inbound = new PassThrough();
  const outbound = new PassThrough();
  const handle = serveStreams(inbound, outbound, host);
  onTestFinished(handle.close);
  const remote = await connectStreams(outbound, inbound);
  onTestFinished(remote.close);
  return remote;
};
