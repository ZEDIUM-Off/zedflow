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

  test('clone copies sealed secrets and isolates subsequent mutations in both directions', () => {
    const shared = new CredentialBarrier();
    shared.seal('anthropic', { apiKey: 'sk-ant-1', headers: { authorization: 'Bearer hdr-1' } });
    shared.seal('openai:after', { access: 'acc-1', refresh: 'ref-1' });

    const snapshot = shared.clone();
    shared.seal('openai:after', { access: 'acc-2', refresh: 'ref-2' });
    shared.clear('anthropic');
    snapshot.seal('openai:apiKey', { apiKey: 'acc-snap' });

    expect(snapshot.sanitizeForTrace('sk-ant-1 Bearer hdr-1 acc-1 ref-1 acc-snap acc-2')).toBe(
      '[REDACTED] [REDACTED] [REDACTED] [REDACTED] [REDACTED] acc-2',
    );
    expect(shared.sanitizeForTrace('sk-ant-1 acc-1 acc-2 ref-2 acc-snap')).toBe(
      'sk-ant-1 acc-1 [REDACTED] [REDACTED] acc-snap',
    );
  });
});

describe('CredentialBarrier streaming redaction', () => {
  const redactor = () => {
    const barrier = new CredentialBarrier();
    barrier.seal('one', { apiKey: 'secret', token: 'abc', access: 'bcd', refresh: 'aaaa' });
    return barrier.createStreamingRedactor();
  };

  test('redacts whole and fragmented secrets and flushes harmless pending suffixes', () => {
    const stream = redactor();
    const output = [
      stream.push('text', 'whole secret, split se'),
      stream.push('text', 'cr'),
      stream.push('text', 'et and se'),
      stream.flush('text'),
    ].join('');
    expect(output).toBe('whole [REDACTED], split [REDACTED] and se');
    expect(output).not.toContain('secret');
  });

  test('masks overlapping matches, shared prefixes and repeated runs', () => {
    const stream = redactor();
    const output = ['a', 'b', 'c', 'd a', 'aa', 'aa']
      .map((part) => stream.push('text', part))
      .join('');
    expect(output + stream.flush('text')).toBe('[REDACTED] [REDACTED]');
  });

  test('keeps independent channel suffixes and discards buffered data on abort', () => {
    const stream = redactor();
    expect(stream.push('text', 'se')).toBe('');
    expect(stream.push('thinking', 'cret')).toBe('cret');
    expect(stream.push('text', 'cret')).toBe('[REDACTED]');
    expect(stream.push('tool', 'se')).toBe('');
    stream.discard();
    expect(stream.flush('tool')).toBe('');
    expect(stream.flush('text')).toBe('');
  });

  test('bounds pending text over a long stream of overlapping prefixes', () => {
    const stream = redactor();
    let output = '';
    for (let index = 0; index < 10000; index++) {
      output += stream.push('text', 'a');
    }
    expect(output + stream.flush('text')).toBe('[REDACTED]');
  });
});
