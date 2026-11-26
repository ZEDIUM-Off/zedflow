import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fauxProvider } from '@earendil-works/pi-ai';
import { AtomicConfigWriter, ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseModelsConfig } from './models-config.ts';
import { ModelRegistry } from './registry.ts';

const tempDirs: string[] = [];

const makePaths = async () => {
  const root = await mkdtemp(join(tmpdir(), 'zf-ai-registry-'));
  tempDirs.push(root);
  return new ScopePaths({ cwd: join(root, 'repo'), globalDir: join(root, 'global') });
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('ModelRegistry', () => {
  test('bootstraps built-in Pi AI providers and resolves explicit references', () => {
    const registry = new ModelRegistry();
    expect(registry.listProviders().length).toBeGreaterThan(0);

    const openaiModels = registry.list({ provider: 'openai', capability: 'chat' });
    expect(openaiModels.length).toBeGreaterThan(0);

    const first = openaiModels[0];
    expect(first).toBeDefined();
    if (first === undefined) {
      return;
    }
    expect(registry.resolve(`openai/${first.id}`).id).toBe(first.id);
    expect(registry.resolve({ provider: 'openai', id: first.id }).id).toBe(first.id);
  });

  test('never selects a default model and throws explicit errors on missing or unknown refs', () => {
    const registry = new ModelRegistry({ includeBuiltins: false });
    expect(() => registry.resolve(undefined)).toThrow(/never selects a default/i);
    expect(() => registry.resolve(null)).toThrow(/never selects a default/i);
    expect(() => registry.resolve('no-slash')).toThrow(/provider\/modelId/i);
    expect(() => registry.resolve({ provider: '', id: 'x' })).toThrow(/non-empty/i);
    expect(() => registry.resolve('unknown-provider/model')).toThrow(/Unknown model provider/i);
  });

  test('merges global and project models.json with project overriding global', async () => {
    const paths = await makePaths();
    const writer = new AtomicConfigWriter();
    await writer.writeJson(paths.modelsFile('global'), {
      providers: {
        local: {
          baseUrl: 'http://global.local/v1',
          models: [
            { id: 'chat-a', reasoning: false },
            { id: 'img-a', type: 'image' },
          ],
        },
      },
    });
    await writer.writeJson(paths.modelsFile('project'), {
      providers: {
        local: {
          baseUrl: 'http://project.local/v1',
          models: [{ id: 'chat-a', reasoning: true, name: 'Project Chat A' }],
        },
      },
    });

    const registry = new ModelRegistry({ includeBuiltins: false });
    await registry.loadFromPaths(paths);

    const chat = registry.resolve('local/chat-a');
    expect(chat.name).toBe('Project Chat A');
    expect(chat.baseUrl).toBe('http://project.local/v1');
    expect(registry.list({ provider: 'local', capability: 'image' }).map((m) => m.id)).toEqual([
      'img-a',
    ]);
    expect(registry.list({ provider: 'local', reasoning: true }).map((m) => m.id)).toEqual([
      'chat-a',
    ]);
  });

  test('resolves models with slashes in model id and supports fauxProvider registration', () => {
    const faux = fauxProvider({
      provider: 'faux',
      models: [{ id: 'org/nested-model', name: 'Nested' }],
    });
    const config = parseModelsConfig({
      providers: {
        gateway: {
          baseUrl: 'https://gw.example/v1',
          models: [{ id: 'anthropic/claude-sonnet-4' }],
        },
      },
    });
    const registry = new ModelRegistry({
      includeBuiltins: false,
      providers: [faux.provider],
      globalConfig: config,
    });

    expect(registry.resolve('faux/org/nested-model').id).toBe('org/nested-model');
    expect(registry.resolve('gateway/anthropic/claude-sonnet-4').id).toBe(
      'anthropic/claude-sonnet-4',
    );
    expect(() => registry.resolve('faux/missing')).toThrow(/Unknown model "missing"/);
  });
});
