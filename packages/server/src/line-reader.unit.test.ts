import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vite-plus/test';
import { LineReader } from './line-reader.ts';

describe('line reader framing and recovery', () => {
  it('can recover after malformed JSON without losing following frames in the chunk', () => {
    const input = new PassThrough();
    const received: unknown[] = [];
    const failures: string[] = [];
    const reader = new LineReader(
      input,
      100,
      (value) => received.push(value),
      (reason) => failures.push(reason),
    );
    input.write('{invalid}\n{"ok":true}\n');
    expect(failures).toEqual(['malformed']);
    expect(received).toEqual([{ ok: true }]);
    reader.close();
    input.destroy();
  });
  it('stops processing the current chunk as soon as its consumer closes it', () => {
    const input = new PassThrough();
    const received: unknown[] = [];
    const reader = new LineReader(
      input,
      100,
      (value) => {
        received.push(value);
        reader.close();
      },
      () => {},
    );
    input.write('1\n2\n3\n');
    expect(received).toEqual([1]);
    expect(input.listenerCount('data')).toBe(0);
    input.destroy();
  });
  it('counts frame bytes rather than Unicode codepoints', () => {
    const input = new PassThrough();
    const failures: string[] = [];
    const reader = new LineReader(
      input,
      4,
      () => {},
      (reason) => failures.push(reason),
    );
    input.write('"😊"\n');
    expect(failures).toEqual(['overflow']);
    reader.close();
    input.destroy();
  });
});
