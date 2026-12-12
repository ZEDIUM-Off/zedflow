import type { Readable } from 'node:stream';
import { assertPortable } from './values.ts';

/** Fixed-size storage keeps fragmented frames linear in time and bounded in memory. */
export class LineReader {
  readonly #input: Readable;
  readonly #maximum: number;
  readonly #receive: (value: unknown) => void;
  readonly #fail: (reason: 'malformed' | 'overflow') => void;
  #buffer: Buffer;
  #length = 0;
  #ended = false;

  public constructor(
    input: Readable,
    maximum: number,
    receive: (value: unknown) => void,
    fail: (reason: 'malformed' | 'overflow') => void,
  ) {
    this.#input = input;
    this.#maximum = maximum;
    this.#receive = receive;
    this.#fail = fail;
    this.#buffer = Buffer.allocUnsafe(maximum);
    input.on('data', this.#data);
  }
  readonly #data = (chunk: Buffer | string): void => {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    let start = 0;
    for (let end = bytes.indexOf(10); end !== -1; end = bytes.indexOf(10, start)) {
      if (!this.#append(bytes.subarray(start, end))) {
        return;
      }
      const frame = this.#buffer.subarray(0, this.#length);
      this.#length = 0;
      this.#frame(frame);
      if (this.#ended) {
        return;
      }
      start = end + 1;
    }
    this.#append(bytes.subarray(start));
  };
  #append(bytes: Buffer): boolean {
    if (this.#length + bytes.length > this.#maximum) {
      this.#fail('overflow');
      return false;
    }
    bytes.copy(this.#buffer, this.#length);
    this.#length += bytes.length;
    return true;
  }
  #frame(frame: Buffer): void {
    try {
      const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(frame));
      assertPortable(value);
      this.#receive(value);
    } catch {
      this.#fail('malformed');
    }
  }
  public close(): void {
    this.#ended = true;
    this.#input.off('data', this.#data).pause();
    this.#buffer = Buffer.alloc(0);
  }
}
