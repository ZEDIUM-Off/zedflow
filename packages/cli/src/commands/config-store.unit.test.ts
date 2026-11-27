import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { buildSettingsPatch, SettingsDocumentStore } from './config-store.ts';

const dirs: string[] = [];

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('SettingsDocumentStore', () => {
  test('normalizes top-level durable/auth/model keys and machine-scoped patches', () => {
    expect(buildSettingsPatch('model=openai/gpt-4o', undefined)).toEqual({
      model: { provider: 'openai', id: 'gpt-4o' },
    });
    expect(buildSettingsPatch('durable.mode=ephemeral', undefined)).toEqual({
      durable: { mode: 'ephemeral' },
    });
    expect(buildSettingsPatch('authProfile=work', undefined)).toEqual({
      authProfile: 'work',
    });
    expect(buildSettingsPatch('customFlag=true', undefined)).toEqual({
      defaults: { customFlag: true },
    });
    expect(buildSettingsPatch('model=anthropic/claude-sonnet', 'reviewer')).toEqual({
      machines: { reviewer: { model: { provider: 'anthropic', id: 'claude-sonnet' } } },
    });
  });

  test('applies settings atomically and resolves layered configuration', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zf-config-store-'));
    dirs.push(root);
    const cwd = join(root, 'proj');
    const globalDir = join(root, 'global');
    await mkdir(cwd, { recursive: true });
    await mkdir(globalDir, { recursive: true });
    const ctx = {
      paths: new ScopePaths({ cwd, globalDir }),
      presenter: new CliPresenter(),
      env: {},
    };
    const store = new SettingsDocumentStore();
    const written = await store.applySetting(ctx, 'project', 'thinking=high', 'agent');
    expect(written.key).toBe('thinking');

    const raw = JSON.parse(await readFile(written.file, 'utf8')) as {
      machines?: Record<string, Record<string, unknown>>;
    };
    expect(raw.machines?.['agent']).toEqual({ thinking: 'high' });

    const resolved = await store.resolveCurrent(ctx, parseCliArgs(['config', 'inspect']), 'agent');
    expect(resolved.value['thinking']).toBe('high');
    expect(resolved.provenance['thinking']?.level).toBe('project-machine');
  });
});
