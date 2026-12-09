import { ConfigValidationError } from '@zf/config';
import { describe, expect, test } from 'vite-plus/test';
import { validateJsonSchema } from './json-schema-validate.ts';

describe('validateJsonSchema', () => {
  test('validates primitives, literals, enums and anyOf', () => {
    for (const [type, value] of [
      ['string', 'ok'],
      ['number', 2],
      ['integer', 2],
      ['boolean', true],
      ['null', null],
    ] as const) {
      expect(() => validateJsonSchema({ type }, value)).not.toThrow();
      expect(() => validateJsonSchema({ type }, undefined)).toThrow(ConfigValidationError);
    }
    expect(() => validateJsonSchema({ type: 'number' }, Infinity)).toThrow(ConfigValidationError);
    expect(() => validateJsonSchema({ type: 'integer' }, 1.5)).toThrow(ConfigValidationError);
    expect(() => validateJsonSchema({ const: 'ok' }, 'bad')).toThrow(ConfigValidationError);
    expect(() => validateJsonSchema({ enum: ['a', 'b'] }, 'c')).toThrow(ConfigValidationError);
    expect(() =>
      validateJsonSchema({ anyOf: [{ type: 'string' }, { type: 'null' }] }, null),
    ).not.toThrow();
    expect(() => validateJsonSchema({ anyOf: [{ type: 'string' }] }, 3)).toThrow(
      ConfigValidationError,
    );
  });

  test('reports exact nested paths and validates required and additional properties', () => {
    const schema = {
      type: 'object',
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id'],
            properties: { id: { type: 'integer' } },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    };
    expect(() => validateJsonSchema(schema, { items: [{ id: 1 }] })).not.toThrow();
    try {
      validateJsonSchema(schema, { items: [{ id: 'bad', extra: 1 }], other: true });
      throw new Error('Expected validation failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      expect((error as ConfigValidationError).issues.map((item) => item.path)).toEqual([
        'items.0.id',
        'items.0.extra',
        'other',
      ]);
    }
    expect(() => validateJsonSchema(schema, {})).toThrow('items');
    expect(() =>
      validateJsonSchema(
        { type: 'object', additionalProperties: { type: 'number' } },
        { a: 'bad' },
      ),
    ).toThrow('a');
  });

  test('validates tuples, optional positions and array bounds', () => {
    const tuple = {
      type: 'array',
      prefixItems: [{ type: 'string' }, { type: 'boolean' }],
      minItems: 1,
      maxItems: 2,
      items: false,
    };
    expect(() => validateJsonSchema(tuple, ['x'])).not.toThrow();
    expect(() => validateJsonSchema(tuple, ['x', true])).not.toThrow();
    for (const bad of [[], ['x', 2], ['x', true, 3]]) {
      expect(() => validateJsonSchema(tuple, bad)).toThrow(ConfigValidationError);
    }
    expect(() => validateJsonSchema({ type: 'array', items: false }, [1])).toThrow(
      ConfigValidationError,
    );
  });
});
