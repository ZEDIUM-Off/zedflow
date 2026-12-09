import { describe, expect, test } from 'vite-plus/test';
import { isSensitiveKey, redactSensitive } from './redact.ts';

describe('resolve/redact', () => {
  test('detects sensitive credential key names case-insensitively', () => {
    expect(isSensitiveKey('apiKey')).toBe(true);
    expect(isSensitiveKey('access_token')).toBe(true);
    expect(isSensitiveKey('Authorization')).toBe(true);
    expect(isSensitiveKey('model')).toBe(false);
  });

  test('recursively masks sensitive fields without mutating the input object', () => {
    const original = {
      model: { provider: 'openai', id: 'gpt-5' },
      headers: { Authorization: 'Bearer secret', 'X-Trace': 'ok' },
      items: [{ apiKey: 'sk-123', label: 'primary' }],
    };
    const sanitized = redactSensitive(original);
    expect(sanitized).toEqual({
      model: { provider: 'openai', id: 'gpt-5' },
      headers: { Authorization: '[REDACTED]', 'X-Trace': 'ok' },
      items: [{ apiKey: '[REDACTED]', label: 'primary' }],
    });
    expect(original.headers.Authorization).toBe('Bearer secret');
  });

  test('preserves numeric LLM token-count telemetry and budget fields while redacting secret strings', () => {
    expect(isSensitiveKey('inputTokens')).toBe(false);
    expect(isSensitiveKey('outputTokens')).toBe(false);
    expect(isSensitiveKey('totalTokens')).toBe(false);
    expect(isSensitiveKey('maxTokens')).toBe(false);
    expect(isSensitiveKey('refreshToken')).toBe(true);
    expect(
      redactSensitive({
        usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20, costUsd: 0.01 },
        maxTokens: 4000,
        suspicious: { inputTokens: 'sk-secret-string', accessToken: 'tok-123' },
      }),
    ).toEqual({
      usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20, costUsd: 0.01 },
      maxTokens: 4000,
      suspicious: { inputTokens: '[REDACTED]', accessToken: '[REDACTED]' },
    });
  });
});
