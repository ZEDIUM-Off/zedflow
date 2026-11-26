import { describe, expect, test } from 'vite-plus/test';
import { assertJsonSerializable } from './types.ts';

describe('assertJsonSerializable', () => {
  test('accepts strictly JSON-serializable primitives, arrays, and plain objects', () => {
    expect(() =>
      assertJsonSerializable({
        text: 'hello',
        count: 42,
        ok: true,
        empty: null,
        optional: undefined,
        nested: [{ id: 'a', tags: ['x', 'y'] }],
      }),
    ).not.toThrow();
    expect(() => assertJsonSerializable(Object.create(null))).not.toThrow();
  });

  test('rejects functions, symbols, bigints, non-finite numbers, and undefined root or items', () => {
    expect(() => assertJsonSerializable(undefined)).toThrow(/Non-serializable value/);
    expect(() => assertJsonSerializable({ fn: () => 1 })).toThrow(/function.*"fn"/);
    expect(() => assertJsonSerializable({ sym: Symbol('s') })).toThrow(/symbol.*"sym"/);
    expect(() => assertJsonSerializable({ num: Number.NaN })).toThrow(/num/);
    expect(() => assertJsonSerializable({ num: Number.POSITIVE_INFINITY })).toThrow(/num/);
    expect(() => assertJsonSerializable({ big: 10n })).toThrow(/bigint/);
    expect(() => assertJsonSerializable([1, undefined])).toThrow(/undefined array item/);
    const withSymbolKey: Record<PropertyKey, unknown> = {};
    withSymbolKey[Symbol('secret')] = 'x';
    expect(() => assertJsonSerializable(withSymbolKey)).toThrow(/symbol key/);
  });

  test('rejects circular references and live class instances', () => {
    const cyclic: Record<string, unknown> = { name: 'root' };
    cyclic['self'] = cyclic;
    expect(() => assertJsonSerializable(cyclic)).toThrow(/Circular reference/);
    expect(() => assertJsonSerializable({ map: new Map() })).toThrow(/Non-plain object.*Map/);
    expect(() => assertJsonSerializable({ date: new Date() })).toThrow(/Non-plain object.*Date/);

    const shared = { value: 1 };
    expect(() => assertJsonSerializable({ first: shared, second: shared })).not.toThrow();
  });
});
