import { execFile } from 'node:child_process';
import { chmod, lstat, readFile, symlink, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vite-plus/test';
import { connectUnix, listenUnix } from '../src/index.ts';
import { createFakeHost, publish, snapshot, target } from './support/fake-host.ts';
import { socketDirectory } from './support/socket-directory.ts';

const exec = promisify(execFile);

describe('private Unix ZCP listener public lifetime', () => {
  it('serves multiple clients, isolates disconnects, and closes all peers with its listener', async () => {
    const directory = await socketDirectory();
    const fake = createFakeHost();
    const listener = await listenUnix(directory.path, fake.host);
    try {
      expect((await lstat(directory.path)).mode & 0o777).toBe(0o600);
      const first = await connectUnix(directory.path);
      const second = await connectUnix(directory.path);
      const seen: number[] = [];
      await first.subscribe(target, () => {});
      await second.subscribe(target, (update) => {
        if (update.type === 'snapshot') {
          seen.push(update.view.version);
        }
      });
      await first.close();
      await expect.poll(() => fake.state.readers.size).toBe(1);
      publish(fake.state);
      await second.projects();
      expect(seen).toEqual([0, 1]);
      expect(await second.read(target)).toEqual(snapshot(1));
      await listener.close();
      await second.closed;
      await listener.closed;
      expect(fake.state.readers.size).toBe(0);
      await expect(lstat(directory.path)).rejects.toMatchObject({ code: 'ENOENT' });
      await listener.close();
    } finally {
      await listener.close();
      await directory.cleanup();
    }
  });

  it('requires private directories and sockets and never removes an existing path', async () => {
    const directory = await socketDirectory();
    const host = createFakeHost().host;
    try {
      await chmod(directory.directory, 0o755);
      await expect(listenUnix(directory.path, host)).rejects.toThrow('owner-only');
      await chmod(directory.directory, 0o700);
      await writeFile(directory.path, 'do not unlink');
      await expect(listenUnix(directory.path, host)).rejects.toMatchObject({ code: 'EADDRINUSE' });
      expect(await readFile(directory.path, 'utf8')).toBe('do not unlink');
      await expect(connectUnix(directory.path)).rejects.toThrow('Unix socket');
      await symlink(directory.path, `${directory.path}-link`);
      await expect(connectUnix(`${directory.path}-link`)).rejects.toThrow('Unix socket');
      await expect(listenUnix('relative.sock', host)).rejects.toThrow('absolute');
    } finally {
      await directory.cleanup();
    }
  });

  it('rejects sockets made accessible to other users', async () => {
    const directory = await socketDirectory();
    const listener = await listenUnix(directory.path, createFakeHost().host);
    try {
      await chmod(directory.path, 0o666);
      await expect(connectUnix(directory.path)).rejects.toThrow('owner-only');
    } finally {
      await listener.close();
      await directory.cleanup();
    }
  });

  it('enforces a maximum connection count without disrupting an existing client', async () => {
    const directory = await socketDirectory();
    const listener = await listenUnix(directory.path, createFakeHost().host, { maxConnections: 1 });
    try {
      const client = await connectUnix(directory.path);
      await expect(connectUnix(directory.path)).rejects.toThrow('closed');
      expect(await client.projects()).toHaveLength(1);
      await client.close();
    } finally {
      await listener.close();
      await directory.cleanup();
    }
  });
  it('retains the shared host pending budget across disconnect and reconnect', async () => {
    const directory = await socketDirectory();
    const fake = createFakeHost();
    let release: (() => void) | undefined;
    let entered: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const listener = await listenUnix(
      directory.path,
      {
        ...fake.host,
        read: async () => {
          entered?.();
          await wait;
          return snapshot();
        },
      },
      { maxPending: 1 },
    );
    try {
      const client = await connectUnix(directory.path);
      const pending = client.read(target);
      const rejected = expect(pending).rejects.toThrow('closed');
      await started;
      await client.close();
      await rejected;
      const busy = await connectUnix(directory.path);
      await expect(busy.projects()).rejects.toMatchObject({ code: -32005, message: 'Host busy' });
      await expect(busy.subscribe(target, () => {})).rejects.toMatchObject({ code: -32005 });
      expect(fake.state.readers.size).toBe(0);
      release?.();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(await busy.projects()).toHaveLength(1);
      const stop = await busy.subscribe(target, () => {});
      stop();
      await expect.poll(() => fake.state.readers.size).toBe(0);
      await busy.projects();
      await busy.close();
    } finally {
      release?.();
      await listener.close();
      await directory.cleanup();
    }
  });
});

describe('independent non-TypeScript wire proof', () => {
  it('uses Python stdlib to call the stdio public server and stream snapshots', async () => {
    const result = await exec('python3', ['packages/server/tests/support/external_peer.py'], {
      timeout: 10_000,
    });
    await writeFile('.artifacts/python-stdio-proof.json', result.stdout);
    expect(JSON.parse(result.stdout)).toMatchObject({
      peer: 'python-stdlib',
      transport: 'stdio',
      passed: true,
    });
    expect(result.stderr).toBe('');
  });

  it('uses Python stdlib over a private Unix socket', async () => {
    const directory = await socketDirectory();
    const fake = createFakeHost();
    const listener = await listenUnix(directory.path, fake.host);
    try {
      const result = await exec(
        'python3',
        ['packages/server/tests/support/external_peer.py', directory.path],
        { timeout: 10_000 },
      );
      await writeFile('.artifacts/python-unix-proof.json', result.stdout);
      expect(JSON.parse(result.stdout)).toMatchObject({ transport: 'unix', passed: true });
      await expect.poll(() => fake.state.readers.size).toBe(0);
    } finally {
      await listener.close();
      await directory.cleanup();
    }
  });
});
