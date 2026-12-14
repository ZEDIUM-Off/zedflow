import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { getDocsPath, getSkillsPath, readDoc } from '@zf/kit';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { Command } from '../command.ts';
import { CliPresenter } from '../output/presenter.ts';
import { DocsCommand, type DocsSignalTarget } from './docs.ts';

const tempDirs: string[] = [];

const createTempInstall = async (withSite: boolean) => {
  await mkdir(join(process.cwd(), '.artifacts/tmp'), { recursive: true });
  const root = await mkdtemp(join(process.cwd(), '.artifacts/tmp', 'zf-docs-cmd-'));
  tempDirs.push(root);
  const docsDir = join(root, 'docs');
  await mkdir(join(docsDir, '.vitepress'), { recursive: true });
  if (withSite) {
    const site = join(root, '.artifacts', 'docs', 'site');
    await mkdir(join(site, 'domains', 'clients'), { recursive: true });
    await writeFile(join(site, 'index.html'), '<h1>Zedflow Docs</h1>');
    await writeFile(join(site, 'domains', 'clients', 'hosting.html'), '<h1>Hosting</h1>');
  }
  return { root, docsDir };
};

const createContext = (cwd: string) => {
  const output: string[] = [];
  const errors: string[] = [];
  const presenter = new CliPresenter({
    stdout: { write: (text) => output.push(text) },
    stderr: { write: (text) => errors.push(text) },
  });
  return {
    output,
    errors,
    ctx: { paths: new ScopePaths({ cwd }), presenter, env: { DISPLAY: ':0' } },
  };
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('DocsCommand', () => {
  test('reads bundled Markdown without loading project configuration', async () => {
    const output: string[] = [];
    const errors: string[] = [];
    const cli = new Command({
      cwd: join(getDocsPath(), 'absent-project'),
      stdout: { write: (text) => output.push(text) },
      stderr: { write: (text) => errors.push(text) },
    });
    expect(await cli.run(['docs'])).toBe(0);
    expect(output.pop()).toBe(readDoc());
    expect(await cli.run(['docs', 'path', '--json'])).toBe(0);
    expect(JSON.parse(output.pop() ?? '')).toEqual({
      docs: getDocsPath(),
      skills: getSkillsPath(),
    });
    const page = 'domains/product/terms/run/TERM.md';
    expect(await cli.run(['docs', page, '--json'])).toBe(0);
    expect(JSON.parse(output.pop() ?? '')).toEqual({ page, markdown: readDoc(page) });
    expect(await cli.run(['docs', '../package.json'])).toBe(1);
    expect(errors.pop()).toContain('Expected index.md');
    expect(await cli.run(['docs', 'bad', 'arguments'])).toBe(1);
    expect(errors.pop()).toContain('Usage:');
  });

  test('rejects incompatible flags and invalid deep links without reading cwd config', async () => {
    const { root } = await createTempInstall(false);
    await writeFile(
      join(root, 'zedflow.config.ts'),
      `throw new Error('must not load cwd config');`,
    );
    const invoke = async (args: readonly string[]) => {
      const output: string[] = [];
      const errors: string[] = [];
      const code = await new Command({
        cwd: root,
        stdout: { write: (text) => output.push(text) },
        stderr: { write: (text) => errors.push(text) },
      }).run(args);
      return { code, stdout: output.join(''), stderr: errors.join('') };
    };

    for (const [args, expected] of [
      [['docs', 'path', '--open'], 'docs path cannot be used with --open'],
      [['docs', '--open', '--json'], 'docs --open cannot be used with --json'],
      [['docs', 'domains/clients/hosting.md', '--open', '--json'], 'docs --open cannot be used'],
      [['docs', '--open', '--connect', join(root, 'missing.sock')], '--connect or --root'],
      [['docs', '--open', '--root', 'demo'], '--connect or --root'],
      [['docs', '--connect', join(root, 'missing.sock')], '--connect or --root'],
      [['docs', '--root', 'demo'], '--connect or --root'],
      [['docs', '../package.json', '--open'], 'Expected index.md'],
    ] as const) {
      const res = await invoke(args);
      expect(res.code, args.join(' ')).toBe(1);
      expect(res.stderr).toContain(expected);
      expect(res.stderr).not.toContain('must not load cwd config');
    }
  });

  test('opens deep link immediately, serves page, and stops cleanly on SIGINT/SIGTERM', async () => {
    const { root, docsDir } = await createTempInstall(true);
    const signals = new EventEmitter();
    const openedUrls: string[] = [];
    const { ctx, output } = createContext(root);
    const cmd = new DocsCommand({
      docsPath: () => docsDir,
      signalTarget: signals as DocsSignalTarget,
      openBrowser: async (url) => {
        expect(output.join('')).toContain(url);
        openedUrls.push(url);
        const res = await fetch(url);
        expect(res.status).toBe(200);
        expect(await res.text()).toBe('<h1>Hosting</h1>');
        signals.emit('SIGINT');
        return { status: 'opened' };
      },
    });

    const code = await cmd.execute(
      ctx,
      parseCliArgs(['docs', 'domains/clients/hosting.md', '--open']),
    );
    expect(code).toBe(0);
    expect(openedUrls).toHaveLength(1);
    expect(openedUrls[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/domains\/clients\/hosting\.html$/);
    expect(signals.listenerCount('SIGINT')).toBe(0);
    expect(signals.listenerCount('SIGTERM')).toBe(0);
    await expect(fetch(openedUrls[0] ?? '')).rejects.toThrow();
  });

  test('keeps URL and server usable on headless skip or launcher failure and exits cleanly on SIGTERM', async () => {
    const { root, docsDir } = await createTempInstall(true);
    for (const outcome of [
      async () => ({ status: 'skipped' as const, reason: 'SSH session' }),
      async () => ({ status: 'failed' as const, reason: 'ENOENT' }),
      async () => {
        throw new Error('launcher crashed');
      },
    ]) {
      const signals = new EventEmitter();
      const { ctx, output } = createContext(root);
      let liveUrl = '';
      let verifyServer: Promise<void> | undefined;
      const cmd = new DocsCommand({
        docsPath: () => docsDir,
        signalTarget: signals as DocsSignalTarget,
        openBrowser: async (url) => {
          liveUrl = url;
          verifyServer = (async () => {
            await Promise.resolve();
            const res = await fetch(liveUrl);
            expect(res.status).toBe(200);
            expect(await res.text()).toBe('<h1>Zedflow Docs</h1>');
            signals.emit('SIGTERM');
          })();
          return outcome();
        },
      });
      expect(await cmd.execute(ctx, parseCliArgs(['docs', '--open']))).toBe(0);
      await verifyServer;
      expect(output.join('')).toContain(liveUrl);
      expect(output.join('')).toContain('open the URL above');
      expect(signals.listenerCount('SIGTERM')).toBe(0);
    }
  });

  test('validates deep links before locating a missing source build', async () => {
    const { root, docsDir } = await createTempInstall(false);
    const { ctx } = createContext(root);
    const cmd = new DocsCommand({ docsPath: () => docsDir });
    await expect(
      cmd.execute(ctx, parseCliArgs(['docs', '../package.json', '--open'])),
    ).rejects.toThrow('Expected index.md');
    await expect(
      cmd.execute(ctx, parseCliArgs(['docs', 'index.md#\nboom', '--open'])),
    ).rejects.toThrow('Expected index.md');
    await expect(cmd.execute(ctx, parseCliArgs(['docs', '--open']))).rejects.toThrow(
      'pnpm docs:build',
    );
  });
});
