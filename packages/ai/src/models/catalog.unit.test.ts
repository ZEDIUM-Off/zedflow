import { describe, expect, test } from 'vite-plus/test';
import type { CredentialStore } from '@earendil-works/pi-ai';
import {
  RegistryModelCatalog,
  isModelEnabled,
  modelReferenceKey,
  intersectModelCatalogs,
} from './catalog.ts';
import { ModelRegistry } from './registry.ts';

const registry = (modelCatalog?: {
  providers?: string[];
  models?: string[];
  disabled?: string[];
}) =>
  new ModelRegistry({
    includeBuiltins: false,
    ...(modelCatalog ? { modelCatalog } : {}),
    globalConfig: {
      providers: {
        local: {
          name: 'Local',
          baseUrl: 'https://private.invalid',
          headers: { authorization: 'private-header' },
          apiKey: 'private-key',
          models: [{ id: 'chat' }, { id: 'org/nested' }, { id: 'image', type: 'image' }],
        },
        other: { models: [{ id: 'chat' }] },
      },
    },
  });

describe('RegistryModelCatalog', () => {
  test('projects typed public provider/model metadata without auth or endpoint fields', () => {
    const catalog = new RegistryModelCatalog(registry(), { providers: ['local'] });
    expect(catalog.listProviders()).toEqual([
      { id: 'local', name: 'Local', enabled: true },
      { id: 'other', name: 'other', enabled: false },
    ]);
    expect(catalog.resolve('local/org/nested')).toEqual({
      provider: 'local',
      id: 'org/nested',
      name: 'org/nested',
      type: 'chat',
      enabled: true,
    });
    expect(catalog.resolve('local/image').type).toBe('image');
    const publicData = JSON.stringify([catalog.listProviders(), catalog.list()]);
    for (const secret of ['private-header', 'private-key', 'private.invalid', 'authorization']) {
      expect(publicData).not.toContain(secret);
    }
  });

  test('rejects unknown and disabled models and intersects provider/model allowlists', () => {
    const catalog = new RegistryModelCatalog(registry(), {
      providers: ['local'],
      models: ['local/chat', 'other/chat'],
      disabled: ['local/image'],
    });
    expect(catalog.resolve({ provider: 'local', id: 'chat' }).enabled).toBe(true);
    for (const ref of ['local/missing', 'missing/chat', 'other/chat', 'local/image']) {
      expect(() => catalog.resolve(ref)).toThrow('unknown or disabled');
    }
    expect(
      new RegistryModelCatalog(registry(), { models: [] }).list().every((m) => !m.enabled),
    ).toBe(true);
    expect(() =>
      new RegistryModelCatalog(registry(), { disabled: ['local/chat'] }).resolve('local/chat'),
    ).toThrow('disabled');
  });

  test('copies restrictions but reflects host registrations without discovering providers', () => {
    const host = registry();
    const config = { models: ['local/chat'] };
    const catalog = new RegistryModelCatalog(host, config);
    config.models.push('local/image');
    expect(() => catalog.resolve('local/image')).toThrow('disabled');
    host.applyConfig({ providers: { local: { models: [{ id: 'new' }] } } });
    expect(catalog.list().some((m) => m.id === 'new')).toBe(true);
  });

  test('catalog listing and resolution never read credentials or ambient auth', () => {
    const forbidden = async (): Promise<never> => {
      throw new Error('Auth must not run');
    };
    const credentials: CredentialStore = {
      read: forbidden,
      list: forbidden,
      modify: forbidden,
      delete: forbidden,
    };
    const host = new ModelRegistry({
      includeBuiltins: false,
      credentials,
      authContext: { env: forbidden, fileExists: forbidden },
      globalConfig: { providers: { local: { models: [{ id: 'chat' }] } } },
    });
    const catalog = new RegistryModelCatalog(host);
    expect(catalog.listProviders()).toHaveLength(1);
    expect(catalog.resolve('local/chat').id).toBe('chat');
  });

  test('registry resolution itself enforces optional host restrictions before provider effects', () => {
    const host = registry({ providers: ['local'], disabled: ['local/chat'] });
    expect(host.resolve('local/image').id).toBe('image');
    expect(new RegistryModelCatalog(host).list().find((m) => m.id === 'chat')?.enabled).toBe(false);
    expect(() => new RegistryModelCatalog(host).resolve('local/chat')).toThrow('disabled');
    expect(() => host.resolve('local/chat')).toThrow('disabled');
    expect(() => host.resolve('other/chat')).toThrow('disabled');
    expect(() => host.resolve('local/unknown')).toThrow('Unknown model');
    expect(registry().resolve('local/chat').id).toBe('chat');
  });

  test('normalizes identity and preserves unrestricted legacy behavior without a policy', () => {
    expect(modelReferenceKey({ provider: ' local ', id: ' org/nested ' })).toBe('local/org/nested');
    expect(() => modelReferenceKey('missing-slash')).toThrow('Invalid model');
    expect(isModelEnabled('legacy-name')).toBe(true);
    expect(isModelEnabled('local/chat', { models: [] })).toBe(false);
  });
});

test('catalog intersection preserves both restrictions and credential-free public availability', () => {
  const combined = intersectModelCatalogs(
    new RegistryModelCatalog(registry(), { providers: ['local'] }),
    new RegistryModelCatalog(registry(), { disabled: ['local/chat'] }),
  );
  expect(combined.resolve('local/image').enabled).toBe(true);
  expect(() => combined.resolve('other/chat')).toThrow('disabled');
  expect(() => combined.resolve('local/chat')).toThrow('disabled');
  expect(combined.list().find((model) => model.provider === 'other')?.enabled).toBe(false);
  expect(combined.listProviders().find((provider) => provider.id === 'other')?.enabled).toBe(false);
});
