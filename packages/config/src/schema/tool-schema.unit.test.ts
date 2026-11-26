import { describe, expect, test } from 'vite-plus/test';
import { ConfigValidationError } from './errors.ts';
import { parseToolManifest } from './tool-schema.ts';

describe('tool-schema', () => {
  test('accepts a valid tool manifest with default flags', () => {
    expect(parseToolManifest({ name: 'traceRead', description: 'Reads trace entries' })).toEqual({
      name: 'traceRead',
      description: 'Reads trace entries',
      readOnly: false,
      tags: [],
    });
  });

  test('rejects invalid names and missing descriptions', () => {
    expect(() => parseToolManifest({ name: '123bad', description: 'x' })).toThrowError(
      ConfigValidationError,
    );
    expect(() => parseToolManifest({ name: 'ok', description: '' })).toThrowError(
      ConfigValidationError,
    );
  });
});
