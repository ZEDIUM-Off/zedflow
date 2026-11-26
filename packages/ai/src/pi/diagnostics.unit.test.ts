import { ModelsError } from '@earendil-works/pi-ai';
import { describe, expect, test } from 'vite-plus/test';
import { CredentialBarrier } from './credential-barrier.ts';
import { classifyProviderError, scrubErrorMessage } from './diagnostics.ts';

describe('diagnostics', () => {
  test('classifies ModelsError codes cleanly', () => {
    const authErr = new ModelsError('auth', 'Missing API key for provider');
    const oauthErr = new ModelsError('oauth', 'OAuth refresh failed');
    const streamErr = new ModelsError('stream', 'Upstream stream closed unexpectedly');

    expect(classifyProviderError(authErr, 'anthropic')).toEqual({
      kind: 'auth',
      retryable: false,
      message: 'Missing API key for provider',
      provider: 'anthropic',
      code: 'auth',
    });
    expect(classifyProviderError(oauthErr)).toMatchObject({ kind: 'auth', retryable: false });
    expect(classifyProviderError(streamErr)).toMatchObject({ kind: 'provider', retryable: true });
  });

  test('classifies HTTP status errors and preserves metadata', () => {
    const rateLimited = Object.assign(new Error('Too many requests'), {
      status: 429,
      provider: 'openai',
    });
    const overloaded = Object.assign(new Error('Service overloaded'), { statusCode: 529 });
    const badRequest = Object.assign(new Error('Invalid model parameter'), { status: 400 });

    expect(classifyProviderError(rateLimited)).toEqual({
      kind: 'rate_limit',
      retryable: true,
      message: 'Too many requests',
      provider: 'openai',
      status: 429,
    });
    expect(classifyProviderError(overloaded)).toMatchObject({
      kind: 'overloaded',
      retryable: true,
      status: 529,
    });
    expect(classifyProviderError(badRequest)).toMatchObject({
      kind: 'invalid_request',
      retryable: false,
      status: 400,
    });
  });

  test('classifies message patterns including context overflow, network, and abort', () => {
    expect(classifyProviderError(new Error('Request aborted by caller'))).toMatchObject({
      kind: 'aborted',
      retryable: false,
    });
    expect(classifyProviderError(new Error('maximum context length exceeded'))).toMatchObject({
      kind: 'context_overflow',
      retryable: false,
    });
    expect(classifyProviderError(new Error('fetch failed: ECONNREFUSED'))).toMatchObject({
      kind: 'network',
      retryable: true,
    });
    expect(classifyProviderError(new Error('completely opaque failure'))).toMatchObject({
      kind: 'unknown',
      retryable: false,
    });
  });

  test('scrubs inline tokens and barrier-sealed secrets from diagnostic messages', () => {
    const barrier = new CredentialBarrier();
    barrier.seal('custom', { apiKey: 'custom-secret-token-xyz' });

    const error = new Error(
      '401 Unauthorized: Bearer eyJhbGciOi.payload.sig with sk-live123456789 and custom-secret-token-xyz',
    );
    const diag = classifyProviderError(error, 'custom', barrier);

    expect(diag.kind).toBe('auth');
    expect(diag.retryable).toBe(false);
    expect(diag.message).not.toContain('eyJhbGciOi');
    expect(diag.message).not.toContain('sk-live123456789');
    expect(diag.message).not.toContain('custom-secret-token-xyz');
    expect(scrubErrorMessage('api_key=supersecret')).toBe('[REDACTED]');
  });
});
