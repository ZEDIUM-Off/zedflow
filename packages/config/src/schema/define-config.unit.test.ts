import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { defineConfig } from './define-config.ts';
import { ConfigValidationError } from './errors.ts';

describe('defineConfig', () => {
  test('validates inputs and freezes defaults', () => {
    const contract = defineConfig({
      schema: z.object({ maxTurns: z.number().int().positive(), verbose: z.boolean() }),
      defaults: { verbose: false },
    });
    expect(Object.isFrozen(contract.defaults)).toBe(true);
    expect(contract.parse({ maxTurns: 5, verbose: true })).toEqual({ maxTurns: 5, verbose: true });
    expect(() => contract.parse({ maxTurns: 0, verbose: false })).toThrowError(
      ConfigValidationError,
    );
  });

  test('exports a JSON schema representation via Zod v4', () => {
    const contract = defineConfig({
      schema: z.object({ mode: z.enum(['durable', 'ephemeral']) }),
    });
    const jsonSchema = contract.toJsonSchema();
    expect(jsonSchema['type']).toBe('object');
    expect(jsonSchema['properties']).toHaveProperty('mode');
  });
});
