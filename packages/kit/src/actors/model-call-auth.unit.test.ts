import { CredentialBarrier } from '@zf/ai';
import { describe, expect, test } from 'vite-plus/test';
import {
  buildAuthFailureResult,
  resolveStaticCredentials,
  sanitizeModelError,
  sanitizeModelText,
} from './model-call-auth.ts';

describe('model-call-auth', () => {
  test('extracts static auth overrides from a manually supplied CredentialBarrier', () => {
    const barrier = new CredentialBarrier();
    barrier.seal('openai', {
      access: 'acc-1',
      refresh: 'ref-1',
      headers: { 'X-Custom': 'yes' },
    });

    const snapshot = resolveStaticCredentials(barrier, 'openai');
    expect(snapshot?.credentials).toBe(barrier);
    expect(snapshot?.authOverrides).toEqual({
      apiKey: 'acc-1',
      headers: { 'X-Custom': 'yes' },
    });

    const missing = resolveStaticCredentials(barrier, 'other');
    expect(missing).toEqual({ credentials: barrier });
    expect(resolveStaticCredentials(undefined, 'openai')).toBeUndefined();
  });

  test('sanitizes text, thrown errors, and auth failure results without leaking secrets', () => {
    const barrier = new CredentialBarrier();
    barrier.seal('openai', { access: 'tok-secret-1', refresh: 'ref-secret-2' });

    expect(sanitizeModelText('leak tok-secret-1 and ref-secret-2', barrier)).toBe(
      'leak [REDACTED] and [REDACTED]',
    );

    const safeErr = new Error('network offline');
    expect(sanitizeModelError(safeErr, barrier)).toBe(safeErr);

    const leakyErr = new Error('rejected ref-secret-2');
    const scrubbed = sanitizeModelError(leakyErr, barrier);
    expect(scrubbed).toBeInstanceOf(Error);
    expect((scrubbed as Error).message).toBe('rejected [REDACTED]');

    const failure = buildAuthFailureResult(
      'openai/gpt-6.2-astra',
      { stopReason: 'error', errorMessage: 'OAuth refresh failed: ref-secret-2' },
      barrier,
    );
    expect(failure).toMatchObject({
      stopReason: 'error',
      modelRef: 'openai/gpt-6.2-astra',
      errorMessage: 'OAuth refresh failed: [REDACTED]',
    });
  });

  test('preserves error name and sanitizes nested error cause and thrown strings', () => {
    const barrier = new CredentialBarrier();
    barrier.seal('openai', { access: 'tok-secret-1', refresh: 'ref-secret-2' });

    const abortErr = Object.assign(new Error('aborted with tok-secret-1'), { name: 'AbortError' });
    const scrubbedAbort = sanitizeModelError(abortErr, barrier) as Error;
    expect(scrubbedAbort).toBeInstanceOf(Error);
    expect(scrubbedAbort.name).toBe('AbortError');
    expect(scrubbedAbort.message).toBe('aborted with [REDACTED]');

    const inner = Object.assign(new Error('cause ref-secret-2'), { name: 'ProviderError' });
    const outer = Object.assign(new Error('outer safe', { cause: inner }), { name: 'ModelsError' });
    const scrubbedOuter = sanitizeModelError(outer, barrier) as Error;
    expect(scrubbedOuter.name).toBe('ModelsError');
    expect(scrubbedOuter.message).toBe('outer safe');
    expect((scrubbedOuter.cause as Error).name).toBe('ProviderError');
    expect((scrubbedOuter.cause as Error).message).toBe('cause [REDACTED]');

    expect(sanitizeModelError('raw tok-secret-1', barrier)).toBe('raw [REDACTED]');
  });
});
