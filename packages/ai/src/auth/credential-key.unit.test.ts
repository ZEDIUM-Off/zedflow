import { describe, expect, test } from 'vite-plus/test';
import { formatAuthKey, parseAuthKey } from './credential-key.ts';

describe('credential-key', () => {
  test('formats base, profile, and machine auth keys with trimming', () => {
    expect(formatAuthKey('openai')).toBe('openai');
    expect(formatAuthKey('  openai  ')).toBe('openai');
    expect(formatAuthKey('openai', { profile: 'work' })).toBe('openai@work');
    expect(formatAuthKey('  anthropic ', { profile: ' team-1 ' })).toBe('anthropic@team-1');
    expect(formatAuthKey('google', { machineId: 'review' })).toBe('google#review');
    expect(formatAuthKey(' xai ', { machineId: ' agent.main ' })).toBe('xai#agent.main');
  });

  test('rejects invalid formatAuthKey inputs', () => {
    expect(() => formatAuthKey('')).toThrow(/Provider id must be non-empty/);
    expect(() => formatAuthKey('   ')).toThrow(/Provider id must be non-empty/);
    expect(() => formatAuthKey('openai@work')).toThrow(/must not contain "@" or "#"/);
    expect(() => formatAuthKey('openai#review')).toThrow(/must not contain "@" or "#"/);
    expect(() => formatAuthKey('openai', { profile: 'work', machineId: 'review' })).toThrow(
      'Cannot specify both profile and machineId for an auth key',
    );
    expect(() => formatAuthKey('openai', { profile: '   ' })).toThrow(
      /Auth profile must be non-empty/,
    );
    expect(() => formatAuthKey('openai', { profile: 'a@b' })).toThrow(
      /must not contain "@" or "#"/,
    );
    expect(() => formatAuthKey('openai', { profile: 'a#b' })).toThrow(
      /must not contain "@" or "#"/,
    );
    expect(() => formatAuthKey('openai', { machineId: '' })).toThrow(
      /Machine id must be non-empty/,
    );
    expect(() => formatAuthKey('openai', { machineId: 'm@1' })).toThrow(
      /must not contain "@" or "#"/,
    );
    expect(() => formatAuthKey('openai', { machineId: 'm#1' })).toThrow(
      /must not contain "@" or "#"/,
    );
  });

  test('parses base, profile, and machine keys round-trip', () => {
    expect(parseAuthKey('openai')).toEqual({
      rawKey: 'openai',
      providerId: 'openai',
    });
    expect(parseAuthKey('openai@work')).toEqual({
      rawKey: 'openai@work',
      providerId: 'openai',
      profile: 'work',
    });
    expect(parseAuthKey('openai#review')).toEqual({
      rawKey: 'openai#review',
      providerId: 'openai',
      machineId: 'review',
    });
    expect(parseAuthKey('  anthropic@billing  ')).toEqual({
      rawKey: 'anthropic@billing',
      providerId: 'anthropic',
      profile: 'billing',
    });
  });

  test('rejects malformed raw auth keys', () => {
    expect(() => parseAuthKey('')).toThrow(/Auth key must be non-empty/);
    expect(() => parseAuthKey('   ')).toThrow(/Auth key must be non-empty/);
    expect(() => parseAuthKey('openai@work#review')).toThrow(/cannot contain both "@" and "#"/);
    expect(() => parseAuthKey('@work')).toThrow(/Provider id must be non-empty/);
    expect(() => parseAuthKey('openai@')).toThrow(/Auth profile must be non-empty/);
    expect(() => parseAuthKey('openai#')).toThrow(/Machine id must be non-empty/);
    expect(() => parseAuthKey('openai@a@b')).toThrow(/must not contain "@" or "#"/);
    expect(() => parseAuthKey('openai#a#b')).toThrow(/must not contain "@" or "#"/);
  });
});
