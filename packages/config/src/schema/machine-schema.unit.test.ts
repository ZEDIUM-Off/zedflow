import { describe, expect, test } from 'vite-plus/test';
import { ConfigValidationError } from './errors.ts';
import { parseMachineManifest } from './machine-schema.ts';

describe('machine-schema', () => {
  test('accepts a valid machine.zf.json manifest and applies default version', () => {
    const manifest = parseMachineManifest({
      id: 'agent-turn',
      entry: './src/machine.ts',
      description: 'Single turn loop',
      defaults: { maxSteps: 8 },
    });
    expect(manifest).toEqual({
      id: 'agent-turn',
      version: '0.0.0',
      entry: './src/machine.ts',
      description: 'Single turn loop',
      defaults: { maxSteps: 8 },
    });
  });

  test('rejects invalid machine ids and unknown properties', () => {
    expect(() => parseMachineManifest({ id: 'Bad_Id', entry: './src/machine.ts' })).toThrowError(
      ConfigValidationError,
    );
    expect(() =>
      parseMachineManifest({ id: 'agent', entry: './src/machine.ts', extra: true }),
    ).toThrowError(ConfigValidationError);
  });
});
