import { describe, expect, it } from 'vite-plus/test';
import { limitsFor } from './options.ts';

describe('transport limits', () => {
  it('sets finite defaults for every resource', () => {
    expect(limitsFor()).toEqual({
      maxFrameBytes: 1048576,
      maxOutputBytes: 2097152,
      maxPending: 64,
      maxSubscriptions: 32,
      maxConnections: 32,
      timeoutMs: 30000,
    });
  });
  it('uses defaults for explicitly undefined options, including through the public type', () => {
    expect(
      limitsFor({
        maxFrameBytes: undefined,
        maxOutputBytes: undefined,
        maxPending: undefined,
        maxSubscriptions: undefined,
        maxConnections: undefined,
        timeoutMs: undefined,
      }),
    ).toEqual(limitsFor());
    expect(limitsFor({ maxPending: 1, timeoutMs: undefined }).maxPending).toBe(1);
  });
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 65])(
    'rejects invalid pending limit %s',
    (maxPending) => {
      expect(() => limitsFor({ maxPending })).toThrow(RangeError);
    },
  );
  it.each([
    'maxFrameBytes',
    'maxOutputBytes',
    'maxSubscriptions',
    'maxConnections',
    'timeoutMs',
  ] as const)('rejects oversized %s', (key) => {
    expect(() => limitsFor({ [key]: Number.MAX_SAFE_INTEGER })).toThrow(RangeError);
  });
  it('accepts stricter limits without mutating defaults', () => {
    expect(limitsFor({ maxPending: 1 }).maxPending).toBe(1);
    expect(limitsFor().maxPending).toBe(64);
  });
});
