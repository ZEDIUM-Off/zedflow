import { describe, expect, test } from 'vite-plus/test';
import { CredentialBarrier } from './credential-barrier.ts';

describe('CredentialBarrier', () => {
  test('seals and resolves provider secrets as isolated clones', () => {
    const barrier = new CredentialBarrier();
    const headers = { 'x-api-key': 'hdr-secret-999' };
    barrier.seal('openai', { apiKey: 'sk-openai-secret', headers });
    headers['x-api-key'] = 'mutated';

    expect(barrier.has('openai')).toBe(true);
    expect(barrier.resolve('openai')).toEqual({
      apiKey: 'sk-openai-secret',
      headers: { 'x-api-key': 'hdr-secret-999' },
    });
    expect(barrier.resolve('missing')).toBeUndefined();
  });

  test('normalizes raw string secrets and rejects empty provider names', () => {
    const barrier = new CredentialBarrier();
    barrier.seal('anthropic', 'sk-ant-123');
    expect(barrier.resolve('anthropic')).toEqual({ apiKey: 'sk-ant-123' });
    expect(() => barrier.seal('   ', 'sk-x')).toThrow(/non-empty/i);
  });

  test('scrubs both sensitive keys and registered raw values from trace payloads', () => {
    const barrier = new CredentialBarrier();
    barrier.seal('anthropic', {
      apiKey: 'sk-ant-live-secret',
      access: 'oauth-access-42',
      refresh: 'oauth-refresh-99',
      headers: { 'x-custom-auth': 'custom-val-77' },
    });

    const sanitized = barrier.sanitizeForTrace({
      model: 'claude-sonnet-4',
      note: 'failed with sk-ant-live-secret and custom-val-77',
      nested: {
        apiKey: 'raw-other-key',
        access: 'oauth-access-42',
        refresh: 'oauth-refresh-99',
        items: ['prefix oauth-access-42 suffix'],
      },
    });

    expect(sanitized).toEqual({
      model: 'claude-sonnet-4',
      note: 'failed with [REDACTED] and [REDACTED]',
      nested: {
        apiKey: '[REDACTED]',
        access: '[REDACTED]',
        refresh: '[REDACTED]',
        items: ['prefix [REDACTED] suffix'],
      },
    });
    expect(() => barrier.assertNoSecrets(sanitized)).not.toThrow();
  });

  test('throws on assertNoSecrets when a sealed value or sensitive field leaks', () => {
    const barrier = new CredentialBarrier();
    barrier.seal('openai', { token: 'tok-secret-value' });

    expect(() => barrier.assertNoSecrets({ msg: 'oops tok-secret-value' })).toThrow(
      /sealed secret value/,
    );
    expect(() => barrier.assertNoSecrets({ auth: { apiKey: 'unsealed-raw' } })).toThrow(
      /sensitive field "auth.apiKey"/,
    );
    expect(() => barrier.assertNoSecrets({ ok: true, count: 3 })).not.toThrow();
  });

  test('clears individual or all sealed providers', () => {
    const barrier = new CredentialBarrier();
    barrier.seal('openai', 'sk-1');
    barrier.seal('anthropic', 'sk-2');
    barrier.clear('openai');

    expect(barrier.has('openai')).toBe(false);
    expect(barrier.has('anthropic')).toBe(true);
    barrier.clear();
    expect(barrier.has('anthropic')).toBe(false);
  });
});
