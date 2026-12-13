import { EventEmitter } from 'node:events';
import { describe, expect, test, vi } from 'vite-plus/test';
import { ScopePaths } from '@zf/config';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { ClientCommand, withTuiSignals, type SignalTarget } from './interact.ts';

class FakeSignals extends EventEmitter implements SignalTarget {}

describe('withTuiSignals', () => {
  test('aborts controller on SIGTERM and removes both signal listeners in finally', async () => {
    const target = new FakeSignals();
    const controller = new AbortController();
    const result = await withTuiSignals(
      controller,
      () =>
        new Promise<number>((resolve) => {
          expect(target.listenerCount('SIGTERM')).toBe(1);
          expect(target.listenerCount('SIGHUP')).toBe(1);
          controller.signal.addEventListener('abort', () => resolve(0), { once: true });
          target.emit('SIGTERM');
        }),
      target,
    );
    expect(result).toBe(0);
    expect(controller.signal.aborted).toBe(true);
    expect(target.listenerCount('SIGTERM')).toBe(0);
    expect(target.listenerCount('SIGHUP')).toBe(0);
  });

  test('aborts controller on SIGHUP and removes both signal listeners in finally', async () => {
    const target = new FakeSignals();
    const controller = new AbortController();
    await withTuiSignals(
      controller,
      () =>
        new Promise<void>((resolve) => {
          controller.signal.addEventListener('abort', () => resolve(), { once: true });
          target.emit('SIGHUP');
        }),
      target,
    );
    expect(controller.signal.aborted).toBe(true);
    expect(target.listenerCount('SIGTERM')).toBe(0);
    expect(target.listenerCount('SIGHUP')).toBe(0);
  });

  test('removes both listeners on normal exit and on error without aborting', async () => {
    const target = new FakeSignals();
    const normal = new AbortController();
    expect(await withTuiSignals(normal, async () => 42, target)).toBe(42);
    expect(normal.signal.aborted).toBe(false);
    expect(target.listenerCount('SIGTERM')).toBe(0);
    expect(target.listenerCount('SIGHUP')).toBe(0);

    const failing = new AbortController();
    await expect(
      withTuiSignals(
        failing,
        async () => {
          throw new Error('boom');
        },
        target,
      ),
    ).rejects.toThrow('boom');
    expect(failing.signal.aborted).toBe(false);
    expect(target.listenerCount('SIGTERM')).toBe(0);
    expect(target.listenerCount('SIGHUP')).toBe(0);
  });
});

describe('ClientCommand signal scoping', () => {
  test('does not install process signal listeners for non-tui commands', async () => {
    const onceSpy = vi.spyOn(process, 'once');
    try {
      const command = new ClientCommand();
      const ctx = {
        paths: new ScopePaths({
          cwd: process.cwd(),
          globalDir: `${process.cwd()}/.artifacts/tmp/no-global`,
        }),
        env: {},
        presenter: new CliPresenter({ stdout: { write: () => {} }, stderr: { write: () => {} } }),
      };
      await expect(command.execute(ctx, parseCliArgs(['projects', 'list']))).resolves.toBe(0);
      const signals = onceSpy.mock.calls.map(([event]) => event);
      expect(signals).not.toContain('SIGTERM');
      expect(signals).not.toContain('SIGHUP');
    } finally {
      onceSpy.mockRestore();
    }
  });
});
