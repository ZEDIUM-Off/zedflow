import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { MachineScaffolder, parseTemplateKind } from './init.ts';

const dirs: string[] = [];

const makeTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-scaffold-'));
  dirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('MachineScaffolder', () => {
  test('scaffolds a machine package and refuses to overwrite non-empty directories', async () => {
    const targetDir = await makeTempDir();
    const scaffolder = new MachineScaffolder();

    const result = await scaffolder.scaffold({
      id: 'my-flow',
      targetDir,
      template: parseTemplateKind('basic-workflow'),
    });

    expect(result.id).toBe('my-flow');
    expect(result.files).toEqual([
      'machine.zf.json',
      'package.json',
      'src/index.ts',
      'src/machine.ts',
      'tests/machine.test.ts',
    ]);
    const manifest = JSON.parse(await readFile(join(result.dir, 'machine.zf.json'), 'utf8')) as {
      id: string;
    };
    expect(manifest.id).toBe('my-flow');

    await expect(scaffolder.scaffold({ id: 'my-flow', targetDir })).rejects.toThrow(/not empty/);
  });

  test('validates template kind and rejects unknown templates', async () => {
    expect(parseTemplateKind(undefined)).toBe('basic-workflow');
    expect(parseTemplateKind('agent-machine')).toBe('agent-machine');
    expect(parseTemplateKind('classifier-router')).toBe('classifier-router');
    expect(() => parseTemplateKind('unknown')).toThrow(/Invalid template/);

    const targetDir = await makeTempDir();
    const existing = join(targetDir, 'occupied');
    const scaffolder = new MachineScaffolder();
    await scaffolder.scaffold({ id: 'occupied', targetDir });
    await writeFile(join(existing, 'extra.txt'), 'keep', 'utf8');
    await expect(scaffolder.scaffold({ id: 'occupied', targetDir })).rejects.toThrow(/not empty/);
  });
});
