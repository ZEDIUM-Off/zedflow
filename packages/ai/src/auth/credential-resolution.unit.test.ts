import { describe, expect, test } from 'vite-plus/test';
import {
  candidateEnvVars,
  collectEnvStatusEntries,
  contextCandidateKeys,
  resolveEnvCredential,
  resolveStoredCredential,
  selectContextCredentials,
} from './credential-resolution.ts';
import type { CredentialStatusEntry } from './credential-resolution.ts';
import { AuthValueResolver } from './value-resolver.ts';

describe('credential-resolution', () => {
  test('resolves env credentials and collects env status entries', () => {
    expect(candidateEnvVars('google', {})).toEqual(['GEMINI_API_KEY', 'GOOGLE_API_KEY']);
    expect(candidateEnvVars('my-gateway', {})).toEqual(['MY_GATEWAY_API_KEY']);
    expect(candidateEnvVars('openai', { openai: ['CUSTOM_OPENAI'] })).toEqual(['CUSTOM_OPENAI']);

    expect(resolveEnvCredential('openai', { OPENAI_API_KEY: 'sk-1' }, {})).toEqual({
      credential: { type: 'api_key', key: 'sk-1' },
      scope: 'env',
      source: 'OPENAI_API_KEY',
      key: 'openai',
    });

    const entries = collectEnvStatusEntries(
      { OPENAI_API_KEY: 'sk-1', CUSTOM_GW_API_KEY: 'sk-2' },
      {},
      ['custom-gw'],
    );
    expect(entries).toEqual(
      expect.arrayContaining([
        {
          key: 'openai',
          providerId: 'openai',
          type: 'api_key',
          scope: 'env',
          source: 'OPENAI_API_KEY',
        },
        {
          key: 'custom-gw',
          providerId: 'custom-gw',
          type: 'api_key',
          scope: 'env',
          source: 'CUSTOM_GW_API_KEY',
        },
      ]),
    );
  });

  test('builds ordered context candidate keys for profile and machine bindings', () => {
    const context = {
      machineId: 'review',
      defaultProfile: 'default',
      providerProfiles: { openai: 'work' },
    };
    expect(contextCandidateKeys('openai', context)).toEqual([
      { rawKey: 'openai@work', providerId: 'openai', profile: 'work' },
      { rawKey: 'openai#review', providerId: 'openai', machineId: 'review' },
    ]);
    expect(contextCandidateKeys('anthropic', context)).toEqual([
      { rawKey: 'anthropic@default', providerId: 'anthropic', profile: 'default' },
      { rawKey: 'anthropic#review', providerId: 'anthropic', machineId: 'review' },
    ]);
  });

  test('selects matching credentials by priority and filters unrelated profiles or machines', () => {
    const context = {
      machineId: 'review',
      defaultProfile: 'default',
      providerProfiles: { openai: 'work' },
    };
    const entries: CredentialStatusEntry[] = [
      { key: 'openai', providerId: 'openai', type: 'api_key', scope: 'env', source: 'OPENAI' },
      {
        key: 'openai@work',
        providerId: 'openai',
        profile: 'work',
        type: 'oauth',
        scope: 'global',
        source: '/g/auth.json',
      },
      {
        key: 'google#review',
        providerId: 'google',
        machineId: 'review',
        type: 'api_key',
        scope: 'project',
        source: '/p/auth.json',
      },
      {
        key: 'xai#other',
        providerId: 'xai',
        machineId: 'other',
        type: 'api_key',
        scope: 'global',
        source: '/g/auth.json',
      },
      {
        key: 'groq@unused',
        providerId: 'groq',
        profile: 'unused',
        type: 'api_key',
        scope: 'global',
        source: '/g/auth.json',
      },
    ];

    expect(selectContextCredentials(entries, context)).toEqual([
      { providerId: 'google', type: 'api_key' },
      { providerId: 'openai', type: 'oauth' },
    ]);
  });

  test('resolves stored api_key references and passes oauth entries through', async () => {
    const resolver = new AuthValueResolver({ env: { SECRET_KEY: 'sk-resolved' } });
    await expect(
      resolveStoredCredential({ type: 'api_key', key: '$SECRET_KEY' }, resolver, undefined),
    ).resolves.toEqual({ type: 'api_key', key: 'sk-resolved' });
    await expect(
      resolveStoredCredential({ type: 'api_key', key: '$MISSING_KEY' }, resolver, undefined),
    ).resolves.toBeUndefined();
    const oauth = { type: 'oauth' as const, access: 'a', refresh: 'r', expires: 123 };
    await expect(resolveStoredCredential(oauth, resolver, undefined)).resolves.toEqual(oauth);
  });
});
