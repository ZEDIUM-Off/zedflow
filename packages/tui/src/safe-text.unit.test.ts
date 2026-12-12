import { describe, expect, it } from 'vite-plus/test';
import { errorText, jsonText, safeText } from './safe-text.ts';

describe('safeText terminal boundary', () => {
  it('removes all C0/C1 terminal controls except newline and expanded tab', () => {
    const controlsAndAscii = Array.from({ length: 160 }, (_, code) =>
      String.fromCodePoint(code),
    ).join('');
    const printableAscii = Array.from({ length: 95 }, (_, offset) =>
      String.fromCodePoint(32 + offset),
    ).join('');
    expect(safeText(controlsAndAscii)).toBe(`    \n${printableAscii}`);
  });

  it('preserves multilingual prose while removing bidi overrides and bounding retained text', () => {
    expect(safeText('日本語 🚀\u202eשלום\u2066\nnext')).toBe('日本語 🚀שלום\nnext');
    expect(safeText('x'.repeat(70_000))).toHaveLength(65_536);
  });

  it('renders only serializable public JSON and handles cyclic or absent values explicitly', () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    expect(jsonText(cyclic)).toBe('[unserializable public value]');
    expect(jsonText(undefined)).toBe('undefined');
    expect(jsonText({ control: '\u001b]52;c;secret\u0007' })).toContain('\\u001b');
    expect(errorText(new Error('offline\u001b[2J'))).toBe('offline[2J');
  });
});
