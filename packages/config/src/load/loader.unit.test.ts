import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { ConfigValidationError } from '../schema/errors.ts';
import { JsonConfigLoader } from './loader.ts';

const tempDirs: string[] = [];

const makeDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-config-loader-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('JsonConfigLoader', () => {
  test('returns undefined when file does not exist', async () => {
    const dir = await makeDir();
    const loader = new JsonConfigLoader();
    expect(await loader.readOptionalJson(join(dir, 'missing.json'))).toBeUndefined();
  });

  test('reads and validates JSON against a Zod schema', async () => {
    const dir = await makeDir();
    const file = join(dir, 'settings.zf.json');
    await writeFile(file, JSON.stringify({ count: 3 }));
    const loader = new JsonConfigLoader();
    const value = await loader.readOptionalSchema(
      file,
      z.object({ count: z.number().int() }),
      'project',
    );
    expect(value).toEqual({ count: 3 });
  });

  test('throws ConfigValidationError with file context on malformed JSON', async () => {
    const dir = await makeDir();
    const file = join(dir, 'broken.json');
    await writeFile(file, '{ not valid json');
    const loader = new JsonConfigLoader();
    await expect(loader.readOptionalJson(file, 'global')).rejects.toThrowError(
      ConfigValidationError,
    );
  });
});
