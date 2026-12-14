import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { Command } from './command.ts';

const tempDirs: string[] = [];

const createTempWorkspace = async () => {
  await mkdir(join(process.cwd(), '.artifacts/tmp'), { recursive: true });
  const root = await mkdtemp(join(process.cwd(), '.artifacts/tmp', 'zf-cmd-unit-'));
  tempDirs.push(root);
  const cwd = join(root, 'project');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  return { root, cwd, globalDir };
};

const createBuffer = () => {
  const chunks: string[] = [];
  return {
    chunks,
    writer: {
      write: (chunk: string): void => {
        chunks.push(chunk);
      },
    },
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

describe('Command', () => {
  test('prints usage and exits 0 when invoked with no arguments or --help', async () => {
    const { cwd, globalDir } = await createTempWorkspace();
    const stdout = createBuffer();
    const stderr = createBuffer();
    const command = new Command({ cwd, globalDir, stdout: stdout.writer, stderr: stderr.writer });
    expect(await command.run([])).toBe(0);
    expect(stdout.chunks.join('')).toContain('Usage: zf');
    expect(stderr.chunks).toEqual([]);

    const helpOut = createBuffer();
    const helpCmd = new Command({ cwd, globalDir, stdout: helpOut.writer, stderr: stderr.writer });
    expect(await helpCmd.run(['--help'])).toBe(0);
    expect(helpOut.chunks.join('')).toContain('Commands:');
  });

  test('reports unknown commands and parse errors on stderr and exits 1', async () => {
    const stdout = createBuffer();
    const stderr = createBuffer();
    const command = new Command({ stdout: stdout.writer, stderr: stderr.writer });
    expect(await command.run(['unknown'])).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks.join('')).toContain('Unknown command: unknown');

    const jsonErr = createBuffer();
    const jsonCmd = new Command({ stdout: stdout.writer, stderr: jsonErr.writer });
    expect(await jsonCmd.run(['--bad-flag', '--json'])).toBe(1);
    expect(JSON.parse(jsonErr.chunks.join(''))).toMatchObject({ ok: false });
  });

  test('rejects removed commands and prototype property names without fallback', async () => {
    const stdout = createBuffer();
    const stderr = createBuffer();
    const command = new Command({ stdout: stdout.writer, stderr: stderr.writer });
    for (const bad of ['packages', 'tools', 'projects', 'toString', 'constructor', '__proto__']) {
      expect(await command.run([bad])).toBe(1);
      expect(stderr.chunks.join('')).toContain(`Unknown command: ${bad}`);
    }
    expect(await command.run(['--help'])).toBe(0);
    expect(stdout.chunks.join('')).toContain(
      '<run|runs|config|auth|models|machines|docs|roots|serve|tui>',
    );
    expect(stdout.chunks.join('')).toContain('--open');
    expect(stdout.chunks.join('')).not.toContain('scaffold');
  });

  test('dispatches local defaultCommand only on empty argv and never inherits global or ancestor defaults', async () => {
    const { root, cwd, globalDir } = await createTempWorkspace();
    await writeFile(
      join(globalDir, 'zedflow.config.ts'),
      `export default { defaultCommand: ['docs', 'path', '--json'] };`,
    );
    await writeFile(
      join(root, 'zedflow.config.ts'),
      `export default { defaultCommand: ['docs', 'path', '--json'] };`,
    );
    const usageOut = createBuffer();
    const usageErr = createBuffer();
    const withoutLocal = new Command({
      cwd,
      globalDir,
      stdout: usageOut.writer,
      stderr: usageErr.writer,
    });
    expect(await withoutLocal.run([])).toBe(0);
    expect(usageOut.chunks.join('')).toContain('Usage: zf');
    await expect(access(join(cwd, '.zedflow'))).rejects.toThrow();

    await writeFile(
      join(cwd, 'zedflow.config.ts'),
      `export default { defaultCommand: ['docs', 'path', '--json'] };`,
    );
    const defaultOut = createBuffer();
    const defaultErr = createBuffer();
    const withLocal = new Command({
      cwd,
      globalDir,
      stdout: defaultOut.writer,
      stderr: defaultErr.writer,
    });
    expect(await withLocal.run([])).toBe(0);
    expect(JSON.parse(defaultOut.chunks.join(''))).toMatchObject({
      docs: expect.any(String) as unknown,
    });
    expect(defaultErr.chunks).toEqual([]);
    await expect(access(join(cwd, '.zedflow'))).rejects.toThrow();
  });

  test('bypasses local defaultCommand discovery for help, flags alone, explicit commands, and --connect', async () => {
    const { cwd, globalDir } = await createTempWorkspace();
    await writeFile(join(cwd, 'zedflow.config.ts'), `throw new Error('do not read local ts');`);
    const invoke = async (args: readonly string[]) => {
      const stdout = createBuffer();
      const stderr = createBuffer();
      const code = await new Command({
        cwd,
        globalDir,
        stdout: stdout.writer,
        stderr: stderr.writer,
      }).run(args);
      return { code, stdout: stdout.chunks.join(''), stderr: stderr.chunks.join('') };
    };

    expect(await invoke(['--help'])).toMatchObject({
      code: 0,
      stdout: expect.stringContaining('Usage: zf') as unknown,
    });
    expect(await invoke(['-h'])).toMatchObject({
      code: 0,
      stdout: expect.stringContaining('Usage: zf') as unknown,
    });
    expect(await invoke(['--json'])).toMatchObject({
      code: 0,
      stdout: expect.stringContaining('Usage: zf') as unknown,
    });
    expect(await invoke(['--cwd', cwd])).toMatchObject({
      code: 0,
      stdout: expect.stringContaining('Usage: zf') as unknown,
    });
    const docs = await invoke(['docs', 'path', '--json']);
    expect(docs.code).toBe(0);
    expect(JSON.parse(docs.stdout)).toMatchObject({ docs: expect.any(String) as unknown });
    const remote = await invoke(['roots', 'list', '--connect', join(cwd, 'missing.sock')]);
    expect(remote.code).toBe(1);
    expect(remote.stderr).not.toContain('do not read local ts');
  });

  test('preserves JSON error shape for failing defaults with --json and avoids leaking payload values', async () => {
    const { cwd, globalDir } = await createTempWorkspace();
    const invoke = async () => {
      const stdout = createBuffer();
      const stderr = createBuffer();
      const code = await new Command({
        cwd,
        globalDir,
        stdout: stdout.writer,
        stderr: stderr.writer,
      }).run([]);
      return { code, stdout: stdout.chunks.join(''), stderr: stderr.chunks.join('') };
    };

    await writeFile(
      join(cwd, 'zedflow.config.ts'),
      `export default { defaultCommand: ['docs', '--unknown-flag', '--prompt', 'top-secret-value', '--json'] };`,
    );
    const badFlag = await invoke();
    expect(badFlag.code).toBe(1);
    expect(badFlag.stdout).toBe('');
    expect(JSON.parse(badFlag.stderr)).toMatchObject({
      ok: false,
      error: 'Unknown flag: --unknown-flag',
    });
    expect(badFlag.stderr).not.toContain('top-secret-value');

    await writeFile(
      join(cwd, 'zedflow.config.ts'),
      `export default { defaultCommand: ['toString', '--prompt', 'top-secret-value', '--json'] };`,
    );
    const proto = await invoke();
    expect(proto.code).toBe(1);
    expect(JSON.parse(proto.stderr)).toMatchObject({
      ok: false,
      error: expect.stringContaining('Unknown command: toString') as unknown,
    });
    expect(proto.stderr).not.toContain('top-secret-value');
  });
});
