import { EventEmitter } from 'node:events';
import type { SpawnOptions } from 'node:child_process';
import { describe, expect, test } from 'vite-plus/test';
import { openBrowser, type SpawnProcess } from './browser-open.ts';

interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: SpawnOptions;
}

const createFakeSpawn = (behavior: 'spawn' | 'error' | 'throw') => {
  const calls: SpawnCall[] = [];
  let unrefCount = 0;
  const spawnProcess: SpawnProcess = (command, args, options) => {
    calls.push({ command, args, options });
    if (behavior === 'throw') {
      throw new Error('spawn failed synchronously');
    }
    const emitter = new EventEmitter();
    const child = Object.assign(emitter, {
      unref: () => {
        unrefCount += 1;
      },
    });
    queueMicrotask(() => {
      if (behavior === 'spawn') {
        emitter.emit('spawn');
      } else {
        emitter.emit('error', new Error('ENOENT'));
      }
    });
    return child;
  };
  return { spawnProcess, calls, getUnrefCount: () => unrefCount };
};

describe('openBrowser', () => {
  test.each([
    ['darwin', 'open', ['http://127.0.0.1:41234/'], {}],
    ['linux', 'xdg-open', ['http://127.0.0.1:41234/'], { DISPLAY: ':0' }],
    ['linux', 'xdg-open', ['http://127.0.0.1:41234/'], { WAYLAND_DISPLAY: 'wayland-0' }],
    ['win32', 'rundll32.exe', ['url.dll,FileProtocolHandler', 'http://127.0.0.1:41234/'], {}],
  ] as const)(
    'uses fixed no-shell launcher on %s and ignores BROWSER env',
    async (platform, expectedCommand, expectedArgs, env) => {
      const fake = createFakeSpawn('spawn');
      const result = await openBrowser('http://127.0.0.1:41234/', {
        platform,
        env: { ...env, BROWSER: 'sh -c evil' },
        spawnProcess: fake.spawnProcess,
      });
      expect(result).toEqual({ status: 'opened' });
      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0]).toEqual({
        command: expectedCommand,
        args: [...expectedArgs],
        options: {
          detached: platform !== 'win32',
          stdio: 'ignore',
          shell: false,
          windowsHide: true,
        },
      });
      expect(fake.getUnrefCount()).toBe(1);
    },
  );

  test('skips launching on SSH, headless Linux, and unsupported platforms', async () => {
    const fake = createFakeSpawn('spawn');
    expect(
      await openBrowser('http://127.0.0.1:41234/', {
        platform: 'linux',
        env: { DISPLAY: ':0', SSH_CONNECTION: '1.2.3.4 22 5.6.7.8 22' },
        spawnProcess: fake.spawnProcess,
      }),
    ).toEqual({ status: 'skipped', reason: 'SSH session' });
    expect(
      await openBrowser('http://127.0.0.1:41234/', {
        platform: 'linux',
        env: {},
        spawnProcess: fake.spawnProcess,
      }),
    ).toEqual({ status: 'skipped', reason: 'no graphical display' });
    expect(
      await openBrowser('http://127.0.0.1:41234/', {
        platform: 'freebsd',
        env: {},
        spawnProcess: fake.spawnProcess,
      }),
    ).toEqual({ status: 'skipped', reason: 'unsupported platform freebsd' });
    expect(fake.calls).toEqual([]);
  });

  test('reports launcher errors cleanly without throwing and refuses non-loopback URLs', async () => {
    const asyncFail = createFakeSpawn('error');
    expect(
      await openBrowser('http://127.0.0.1:41234/', {
        platform: 'linux',
        env: { DISPLAY: ':0' },
        spawnProcess: asyncFail.spawnProcess,
      }),
    ).toEqual({ status: 'failed', reason: 'ENOENT' });

    const syncFail = createFakeSpawn('throw');
    expect(
      await openBrowser('http://127.0.0.1:41234/', {
        platform: 'darwin',
        env: {},
        spawnProcess: syncFail.spawnProcess,
      }),
    ).toEqual({ status: 'failed', reason: 'spawn failed synchronously' });

    for (const badUrl of [
      'https://example.com/',
      'file:///etc/passwd',
      'http://localhost:41234/',
      'http://127.0.0.1:41234/\nfoo',
    ]) {
      expect(
        await openBrowser(badUrl, {
          platform: 'darwin',
          env: {},
          spawnProcess: createFakeSpawn('spawn').spawnProcess,
        }),
      ).toEqual({ status: 'failed', reason: 'Refused to open non-loopback URL' });
    }
  });
});
