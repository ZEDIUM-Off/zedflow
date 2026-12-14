import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { connectStreams, listenUnix } from '@zf/server';
import { expect, test, onTestFinished } from 'vite-plus/test';
import { Command, openRoot } from '../../src/index.ts';
import { project } from './fixtures.ts';

type Project = Awaited<ReturnType<typeof project>>;
const run = async ({ cwd, globalDir }: Project, ...args: string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const command = new Command({
    cwd,
    globalDir,
    env: {},
    stdout: { write: (chunk) => out.push(chunk) },
    stderr: { write: (chunk) => err.push(chunk) },
  });
  const status = await command.run([...args, '--json']);
  return { status, payload: JSON.parse((status === 0 ? out : err).join('')) as unknown };
};

const spawnServer = async ({ cwd, globalDir }: Project, ...args: string[]) => {
  const child = spawn(
    process.execPath,
    [resolve('packages/cli/bin/zf.ts'), ...args, '--global-dir', globalDir],
    { cwd, env: { PATH: process.env['PATH'], HOME: globalDir } },
  );
  const ended = new Promise<number | null>((resolve) => child.once('exit', resolve));
  onTestFinished(() => {
    if (child.exitCode === null) {
      child.kill();
    }
  });
  const peer = await connectStreams(child.stdout, child.stdin, { timeoutMs: 8000 });
  onTestFinished(peer.close);
  return { peer, ended };
};

const rootId = 'root';

test('stdio discovery is read only by default and the process releases its transport on EOF', async () => {
  const app = await project(`console.log('operator diagnostics');export default {};`);
  const { peer, ended } = await spawnServer(app, 'serve', '.', '--machine', 'agent', '--structure');
  expect(peer.start).toBeUndefined();
  expect(peer.send).toBeUndefined();
  expect(peer.resume).toBeUndefined();
  expect(await peer.roots()).toEqual([{ id: rootId }]);
  expect(await peer.machines({ rootId })).toMatchObject([
    { id: 'agent', contract: { id: 'agent' } },
  ]);
  await peer.close();
  expect(await ended).toBe(0);
}, 12000);

test('run --zcp exposes only its root to peers and never grants another launch', async () => {
  const app = await project();
  const other = await (
    await openRoot(app)
  ).start?.({ rootId, machineId: 'agent', requestId: 'other' });
  if (!other) {
    throw new Error('Expected launch');
  }
  const { peer } = await spawnServer(app, 'run', 'agent', '--zcp', '--allow-control');
  expect(peer.start).toBeUndefined();
  const { items } = await peer.runs({ rootId, limit: 10 });
  expect(items).toHaveLength(1);
  const runId = items[0]?.runId;
  if (!runId) {
    throw new Error('Missing root');
  }
  expect(runId).not.toEqual(other.runId);
  await expect(peer.read({ rootId, runId: other.runId })).rejects.toThrow();
  expect(
    await peer.send?.({ rootId, runId, requestId: 'reset', event: { type: 'RESET' } }),
  ).toMatchObject({ persisted: true });
}, 12000);

test('a Unix CLI client never touches the decoy root even for start, send and query', async () => {
  const app = await project();
  const decoy = await project(`throw Error('Do not load me');`);
  const listener = await listenUnix(
    app.socket,
    await openRoot({ ...app, env: { ANTHROPIC_API_KEY: 'test-host-key' } }),
  );
  onTestFinished(listener.close);
  const request = (...args: string[]) => run(decoy, '--connect', app.socket, ...args);
  expect(await request('roots', 'list')).toMatchObject({
    status: 0,
    payload: { roots: [{ id: rootId }] },
  });
  const started = await request('run', 'agent');
  expect(started).toMatchObject({ status: 0, payload: { machineId: 'agent' } });
  const { runId } = started.payload as { runId: string };
  expect(
    await request('runs', 'send', runId, '--event', '{"type":"SET_THINKING","thinking":"high"}'),
  ).toMatchObject({ status: 0, payload: { persisted: true } });
  expect(await request('runs', 'read', runId)).toMatchObject({
    status: 0,
    payload: { data: { thinking: 'high' } },
  });
  expect(await request('runs', 'query', runId, 'models', '--limit', '1')).toMatchObject({
    status: 0,
    payload: { items: [{ provider: 'anthropic', id: expect.any(String) as unknown }] },
  });
  expect(await request('auth', 'status')).toMatchObject({
    status: 1,
    payload: { error: 'Unavailable client operation' },
  });
  expect(await request('run', 'agent', '--model', 'ignored/x')).toMatchObject({ status: 1 });
});

test('serv only opens registered roots and honors separate launch and control grants', async () => {
  const app = await project();
  await writeFile(join(app.globalDir, 'zedflow.config.ts'), `export default {roots:{demo:'..'}};`);
  expect(await run(app, 'roots', 'list')).toMatchObject({
    status: 0,
    payload: { roots: [{ id: 'demo' }] },
  });
  expect(await run(app, '--root', 'demo', 'machines', 'list')).toMatchObject({
    status: 0,
    payload: {
      machines: expect.arrayContaining([expect.objectContaining({ id: 'agent' })]) as unknown,
    },
  });
  expect(await run(app, 'projects', 'list')).toMatchObject({ status: 1 });
  expect(await run(app, '--project', 'demo', 'machines', 'list')).toMatchObject({ status: 1 });
  const { peer } = await spawnServer(app, 'serv', '--allow-start');
  expect(await peer.roots()).toEqual([{ id: 'demo' }]);
  expect(peer.send).toBeUndefined();
  await expect(peer.machines({ rootId: app.cwd })).rejects.toThrow();
  expect(
    await peer.start?.({ rootId: 'demo', machineId: 'agent', requestId: 'first' }),
  ).toMatchObject({ rootId: 'demo', interactive: false });
}, 12000);

test('refuses a missing root, an invalid scope or incompatible transports before serving', async () => {
  const app = await project();
  expect(await run(app, 'serve', './missing')).toMatchObject({
    status: 1,
    payload: { error: 'No .zedflow directory found in ./missing' },
  });
  expect(await run(app, 'serve', '.', '--machine', 'missing')).toMatchObject({ status: 1 });
  expect(await run(app, 'tui', '--attach=')).toMatchObject({
    status: 1,
    payload: { error: 'Use zf tui --attach <runId> without launch options' },
  });
  expect(await run(app, 'run', 'agent', '--attach', 'ignored')).toMatchObject({ status: 1 });
  expect(await run(app, 'run', 'agent', '--connect', 'missing', '--zcp')).toMatchObject({
    status: 1,
  });
});

test('bare zf redirects config console output to stderr for local JSON and ZCP defaults', async () => {
  const zcpApp = await project(
    `console.log('CONFIG_LOG');export default { defaultCommand: ['serve', '.'] };`,
  );
  const child = spawn(process.execPath, [resolve('packages/cli/bin/zf.ts')], {
    cwd: zcpApp.cwd,
    env: { PATH: process.env['PATH'], HOME: zcpApp.globalDir },
  });
  const ended = new Promise<number | null>((resolveExit) => child.once('exit', resolveExit));
  onTestFinished(() => {
    if (child.exitCode === null) {
      child.kill();
    }
  });
  const peer = await connectStreams(child.stdout, child.stdin, { timeoutMs: 8000 });
  onTestFinished(peer.close);
  expect(await peer.roots()).toEqual([{ id: rootId }]);
  await peer.close();
  expect(await ended).toBe(0);

  const jsonApp = await project(
    `console.log('CONFIG_LOG');export default { defaultCommand: ['docs', 'path', '--json'] };`,
  );
  const docsChild = spawn(process.execPath, [resolve('packages/cli/bin/zf.ts')], {
    cwd: jsonApp.cwd,
    env: { PATH: process.env['PATH'], HOME: jsonApp.globalDir },
  });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  docsChild.stdout.on('data', (chunk: Buffer) => out.push(chunk));
  docsChild.stderr.on('data', (chunk: Buffer) => err.push(chunk));
  const code = await new Promise<number | null>((resolveExit) =>
    docsChild.once('exit', resolveExit),
  );
  expect(code).toBe(0);
  expect(JSON.parse(Buffer.concat(out).toString('utf8'))).toMatchObject({
    docs: expect.any(String) as unknown,
  });
  expect(Buffer.concat(err).toString('utf8')).toContain('CONFIG_LOG');
}, 12000);
