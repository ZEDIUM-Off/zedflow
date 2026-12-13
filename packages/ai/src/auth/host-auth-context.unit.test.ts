import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createHostAuthContext } from './host-auth-context.ts';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('createHostAuthContext', () => {
  test('isolates env lookups and tilde file paths from ambient process state', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zf-host-auth-ctx-'));
    dirs.push(root);
    const adc = join(root, 'adc.json');
    await writeFile(adc, '{}');

    const isolated = createHostAuthContext({ OPENAI_API_KEY: 'sk-only', EMPTY: '   ' });
    expect(await isolated.env('OPENAI_API_KEY')).toBe('sk-only');
    expect(await isolated.env('EMPTY')).toBeUndefined();
    expect(await isolated.env('PATH')).toBeUndefined();
    expect(await isolated.fileExists(adc)).toBe(true);
    expect(await isolated.fileExists('~/adc.json')).toBe(false);

    const withHome = createHostAuthContext({ HOME: root });
    expect(await withHome.fileExists('~/adc.json')).toBe(true);
    expect(await withHome.fileExists('~')).toBe(true);
    expect(await withHome.fileExists('~/missing.json')).toBe(false);
    expect(await withHome.fileExists('~other/adc.json')).toBe(false);

    const withProfile = createHostAuthContext({ USERPROFILE: root });
    expect(await withProfile.fileExists('~/adc.json')).toBe(true);
  });
});
