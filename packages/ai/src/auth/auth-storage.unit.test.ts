import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigValidationError } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { AuthFileStorage } from './auth-storage.ts';

const tempDirs: string[] = [];

const makeAuthFile = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-ai-auth-storage-'));
  tempDirs.push(dir);
  return join(dir, '.zedflow', 'auth.json');
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('AuthFileStorage', () => {
  test('returns empty state before auth.json exists', async () => {
    const file = await makeAuthFile();
    const storage = new AuthFileStorage(file);

    expect(storage.filePath).toBe(file);
    await expect(storage.get('openai')).resolves.toBeUndefined();
    await expect(storage.has('openai')).resolves.toBe(false);
    await expect(storage.listProviders()).resolves.toEqual([]);
    await expect(storage.list()).resolves.toEqual([]);
  });

  test('stores API key and OAuth credentials with 0600 permissions', async () => {
    const file = await makeAuthFile();
    const storage = new AuthFileStorage(file);

    await storage.set('openai', { type: 'api_key', key: 'sk-openai-123' });
    await storage.set('anthropic', {
      type: 'oauth',
      access: 'acc-1',
      refresh: 'ref-1',
      expires: 1_900_000_000,
    });

    const info = await stat(file);
    expect(info.mode & 0o777).toBe(0o600);
    await expect(storage.has('openai')).resolves.toBe(true);
    await expect(storage.get('openai')).resolves.toEqual({ type: 'api_key', key: 'sk-openai-123' });
    await expect(storage.get('anthropic')).resolves.toEqual({
      type: 'oauth',
      access: 'acc-1',
      refresh: 'ref-1',
      expires: 1_900_000_000,
    });
    await expect(storage.listProviders()).resolves.toEqual(['anthropic', 'openai']);
    await expect(storage.list()).resolves.toEqual([
      { providerId: 'anthropic', type: 'oauth' },
      { providerId: 'openai', type: 'api_key' },
    ]);
  });

  test('removes entries and supports serialized modify under lock', async () => {
    const file = await makeAuthFile();
    const storage = new AuthFileStorage(file);

    await storage.set('openai', { type: 'api_key', key: 'sk-old' });
    const unchanged = await storage.modify('openai', async () => undefined);
    expect(unchanged).toEqual({ type: 'api_key', key: 'sk-old' });

    const updated = await storage.modify('openai', async (current) => ({
      type: 'api_key',
      key: `${current?.type === 'api_key' ? (current.key ?? '') : ''}-v2`,
    }));
    expect(updated).toEqual({ type: 'api_key', key: 'sk-old-v2' });

    await expect(storage.remove('openai')).resolves.toBe(true);
    await expect(storage.remove('openai')).resolves.toBe(false);
    await expect(storage.has('openai')).resolves.toBe(false);
  });

  test('serializes concurrent writes safely without losing entries', async () => {
    const file = await makeAuthFile();
    const storage = new AuthFileStorage(file, { lockRetries: 20 });

    await Promise.all([
      storage.set('openai', { type: 'api_key', key: 'sk-1' }),
      storage.set('anthropic', { type: 'api_key', key: 'sk-2' }),
      storage.set('google', { type: 'api_key', key: 'sk-3' }),
    ]);

    await expect(storage.listProviders()).resolves.toEqual(['anthropic', 'google', 'openai']);
  });

  test('throws ConfigValidationError on malformed auth.json entries', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zf-ai-auth-bad-'));
    tempDirs.push(dir);
    const file = join(dir, 'auth.json');
    await writeFile(file, JSON.stringify({ openai: { type: 'unknown' } }), 'utf8');

    const storage = new AuthFileStorage(file);
    await expect(storage.get('openai')).rejects.toBeInstanceOf(ConfigValidationError);
  });
});
