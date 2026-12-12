import { describe, expect, it } from 'vite-plus/test';
import { assertPortable, check, send, update, view } from './values.ts';
import { snapshot } from '../tests/support/fake-host.ts';

describe('portable DTOs', () => {
  it.each([
    undefined,
    () => {},
    Symbol('x'),
    1n,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    new Date(),
    new Map(),
  ])('rejects non-JSON values %s', (value) => {
    expect(() => assertPortable(value)).toThrow();
  });
  it.each([null, true, false, 1, 'text', [], {}, { event: ['x', null, { value: 1 }] }])(
    'accepts JSON value %j',
    (value) => {
      expect(() => assertPortable(value)).not.toThrow();
    },
  );
  it('accepts null-prototype JSON dictionaries without accepting non-JSON members', () => {
    const dictionary = Object.assign(Object.create(null) as Record<string, unknown>, {
      nested: Object.assign(Object.create(null) as Record<string, unknown>, { value: 1 }),
    });
    expect(() => assertPortable(dictionary)).not.toThrow();
    dictionary['invalid'] = undefined;
    expect(() => assertPortable(dictionary)).toThrow('Non-JSON value');
  });
  it('rejects cyclic and excessively nested values', () => {
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);
    expect(() => assertPortable(cyclic)).toThrow('nesting');
    let nested: unknown = null;
    for (let index = 0; index < 65; index += 1) {
      nested = [nested];
    }
    expect(() => assertPortable(nested)).toThrow('nesting');
  });
  it('rejects incomplete views, native context and invalid revisions', () => {
    const { state: _state, ...missing } = snapshot();
    expect(view.safeParse(missing).success).toBe(false);
    expect(view.safeParse({ ...snapshot(), context: { secret: true } }).success).toBe(false);
    expect(view.safeParse({ ...snapshot(), version: -1 }).success).toBe(false);
    expect(view.safeParse({ ...snapshot(), version: 0.1 }).success).toBe(false);
    expect(view.safeParse(snapshot()).success).toBe(true);
  });
  it('preserves native check rejection metadata while validating its required shape', () => {
    expect(
      check.safeParse({
        status: 'partial',
        rejections: [{ source: 'child', reasons: [{ type: 'guard', name: 'allowed' }] }],
      }).success,
    ).toBe(true);
    expect(check.safeParse({ status: 'rejected', rejections: [] }).success).toBe(false);
    expect(
      check.safeParse({ status: 'rejected', rejections: [{ source: 'child', reasons: [] }] })
        .success,
    ).toBe(false);
    expect(send.safeParse({ status: 'duplicate', persisted: true }).success).toBe(true);
    expect(send.safeParse({ status: 'applied' }).success).toBe(false);
  });
  it('only accepts explicitly typed updates with JSON payloads', () => {
    expect(
      update.safeParse({ type: 'emitted', event: { type: 'model.delta', text: 'x' } }).success,
    ).toBe(true);
    expect(update.safeParse({ type: 'gap', dropped: 0 }).success).toBe(false);
    expect(update.safeParse({ type: 'context', value: {} }).success).toBe(false);
  });
});
