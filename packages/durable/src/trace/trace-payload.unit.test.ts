import { expect, test } from 'vite-plus/test';
import { TracePayloadSanitizer, readActorAddress } from './trace-payload.ts';

test('TracePayloadSanitizer bounds Unicode, escaped strings, huge arrays and wide records', () => {
  const sanitizer = new TracePayloadSanitizer({ maxStringLength: 128, maxPayloadBytes: 256 });
  for (const value of [
    '🌍'.repeat(1_000),
    '\u0000'.repeat(1_000),
    Array.from({ length: 10_000 }, () => 'large'),
    Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`key${String(i)}`, 'large'])),
  ]) {
    const output = JSON.stringify(sanitizer.sanitize(value));
    expect(Buffer.byteLength(output)).toBeLessThanOrEqual(256);
    expect(output).toContain('[Truncated]');
  }
  expect(() => new TracePayloadSanitizer({ maxPayloadBytes: 1 })).toThrow();
  expect(() => new TracePayloadSanitizer({ maxStringLength: -1 })).toThrow();
});

test('TracePayloadSanitizer redacts secrets, sanitizes special values and handles cycles', () => {
  const value: Record<string, unknown> = {
    password: 'secret',
    safe: [true, null, 3n, Symbol('symbol'), () => 1],
    error: new Error('failure'),
    actor: { id: 'child', send: () => 1, getSnapshot: () => 1 },
  };
  value['self'] = value;
  const output = JSON.stringify(new TracePayloadSanitizer().sanitize(value));
  expect(output).not.toContain('secret');
  expect(output).toContain('[REDACTED]');
  expect(output).toContain('[Circular]');
  expect(output).toContain('[Function]');
  expect(output).toContain('"@actor":"child"');
  expect(output).toContain('failure');
  expect(readActorAddress(undefined, 'fallback')).toBe('fallback');
  expect(readActorAddress({ address: 'address', id: 'id' })).toBe('address');
});

test('TracePayloadSanitizer preserves prototype-named data without mutating prototypes', () => {
  const output = new TracePayloadSanitizer().sanitize(JSON.parse('{"__proto__":{"safe":1}}'));
  expect(JSON.stringify(output)).toBe('{"__proto__":{"safe":1}}');
  expect(Object.getPrototypeOf(output)).toBe(Object.prototype);
});
