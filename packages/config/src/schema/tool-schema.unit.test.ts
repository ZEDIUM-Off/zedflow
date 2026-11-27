import { describe, expect, test } from 'vite-plus/test';
import { ConfigValidationError } from './errors.ts';
import { parseToolManifest } from './tool-schema.ts';

describe('tool-schema', () => {
  test('accepts a valid tool manifest with default flags including unsafe replay policy', () => {
    expect(parseToolManifest({ name: 'traceRead', description: 'Reads trace entries' })).toEqual({
      name: 'traceRead',
      description: 'Reads trace entries',
      readOnly: false,
      replay: 'unsafe',
      tags: [],
    });
  });

  test('accepts explicit safe and unsafe replay policies', () => {
    expect(
      parseToolManifest({ name: 'readFile', description: 'Reads a file', replay: 'safe' }).replay,
    ).toBe('safe');
    expect(
      parseToolManifest({ name: 'runShell', description: 'Runs shell', replay: 'unsafe' }).replay,
    ).toBe('unsafe');
  });

  test('rejects invalid names, missing descriptions, and invalid replay policies', () => {
    expect(() => parseToolManifest({ name: '123bad', description: 'x' })).toThrowError(
      ConfigValidationError,
    );
    expect(() => parseToolManifest({ name: 'ok', description: '' })).toThrowError(
      ConfigValidationError,
    );
    expect(() =>
      parseToolManifest({ name: 'ok', description: 'desc', replay: 'always' }),
    ).toThrowError(ConfigValidationError);
  });
});
