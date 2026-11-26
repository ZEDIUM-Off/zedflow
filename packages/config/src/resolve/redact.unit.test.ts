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
});
