import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigValidationError } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { loadLocalDefaultCommand } from './default-command.ts';

const tempDirs: string[] = [];

const createTempWorkspace = async (): Promise<{
  readonly root: string;
  readonly cwd: string;
  readonly globalDir: string;
}> => {
  await mkdir(join(process.cwd(), '.artifacts/tmp'), { recursive: true });
  const root = await mkdtemp(join(process.cwd(), '.artifacts/tmp', 'zf-default-cmd-'));
  tempDirs.push(root);
  const cwd = join(root, 'work dir');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  return { root, cwd, globalDir };
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('loadLocalDefaultCommand', () => {
  test('returns undefined when local config is missing and ignores global or ancestor defaults', async () => {
    const { root, cwd, globalDir } = await createTempWorkspace();
    await writeFile(
      join(globalDir, 'zedflow.config.ts'),
      "throw new Error('do not read global default');",
    );
    await writeFile(
      join(root, 'zedflow.config.ts'),
      "throw new Error('do not read ancestor default');",
    );

    expect(await loadLocalDefaultCommand({ cwd, globalDir })).toBeUndefined();
    await expect(access(join(cwd, '.zedflow'))).rejects.toThrow();
  });

  test('loads local defaultCommand, reuses identical fingerprints, and reloads after edits', async () => {
    const { cwd, globalDir } = await createTempWorkspace();
    const configPath = join(cwd, 'zedflow.config.ts');
    const counterPath = join(cwd, 'eval-count.txt');
    await writeFile(
      configPath,
      `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(counterPath)}, 'x');
export default { defaultCommand: ['docs', 'path', '--json'] };`,
    );

    expect(await loadLocalDefaultCommand({ cwd, globalDir })).toEqual(['docs', 'path', '--json']);
    expect(await loadLocalDefaultCommand({ cwd, globalDir })).toEqual(['docs', 'path', '--json']);
    expect(await readFile(counterPath, 'utf8')).toBe('x');

    await writeFile(
      configPath,
      `export default { defaultCommand: ['tui', 'agent', '--ephemeral'] };`,
    );
    expect(await loadLocalDefaultCommand({ cwd, globalDir })).toEqual([
      'tui',
      'agent',
      '--ephemeral',
    ]);
    await expect(access(join(cwd, '.zedflow'))).rejects.toThrow();
  });

  test('rejects malformed local defaultCommand with ConfigValidationError', async () => {
    const { cwd, globalDir } = await createTempWorkspace();
    await writeFile(
      join(cwd, 'zedflow.config.ts'),
      `export default { defaultCommand: ['--json'] };`,
    );

    await expect(loadLocalDefaultCommand({ cwd, globalDir })).rejects.toBeInstanceOf(
      ConfigValidationError,
    );
  });
});
