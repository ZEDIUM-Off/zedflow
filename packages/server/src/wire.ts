import type { Readable, Writable } from 'node:stream';
import type { Limits } from './options.ts';
import { assertPortable } from './values.ts';
import { LineReader } from './line-reader.ts';

/** A bounded UTF-8 NDJSON connection. No output queue exists beyond Node's bounded buffer. */
export class Wire {
  readonly #input: Readable;
  readonly #output: Writable;
  readonly #limits: Limits;
  readonly #owned: boolean;
  readonly #reader: LineReader;
  #ended = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #resolveClosed: () => void = () => {};
  public readonly closed = new Promise<void>((resolve) => {
    this.#resolveClosed = resolve;
  });
  public receive: (value: unknown) => void = () => {};
  public malformed: () => void = () => {
    this.close();
  };

  public constructor(input: Readable, output: Writable, limits: Limits, owned = true) {
    this.#input = input;
    this.#output = output;
    this.#limits = limits;
    this.#owned = owned;
    this.#reader = new LineReader(
      input,
      limits.maxFrameBytes,
      (value) => this.receive(value),
      (reason) => {
        if (reason === 'overflow') {
          this.close();
        } else {
          this.malformed();
        }
      },
    );
    input.on('end', this.close);
    input.on('close', this.close);
    input.on('error', this.close);
    output.on('error', this.close);
    output.on('close', this.close);
    output.on('drain', this.#drain);
  }
  public get ended(): boolean {
    return this.#ended;
  }

  public readonly send = (value: unknown): void => {
    if (!this.trySend(value)) {
      this.close();
    }
  };

  /** Oversized frames are refused without closing, allowing a bounded RPC error instead. */
  public readonly trySend = (value: unknown): boolean => {
    if (this.#ended) {
      return false;
    }
    try {
      assertPortable(value);
      const frame = Buffer.from(`${JSON.stringify(value)}\n`);
      if (frame.length - 1 > this.#limits.maxFrameBytes) {
        return false;
      }
      return this.#write(frame);
    } catch {
      this.close();
      return false;
    }
  };

  #write(frame: Buffer): boolean {
    if (this.#output.writableLength + frame.length > this.#limits.maxOutputBytes) {
      this.close();
      return false;
    }
    if (!this.#output.write(frame) && !this.#timer) {
      this.#timer = setTimeout(this.close, this.#limits.timeoutMs);
    }
    return true;
  }
  readonly #drain = (): void => {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  };
  public readonly close = (): void => {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    this.#drain();
    this.#reader.close();
    this.#input.off('end', this.close).off('close', this.close);
    this.#output.off('close', this.close).off('drain', this.#drain);
    this.#releaseStreams();
    this.#resolveClosed();
  };
  #releaseStreams(): void {
    if (this.#owned) {
      this.#input.destroy();
      this.#output.destroy();
    } else {
      this.#input.off('error', this.close);
      this.#output.off('error', this.close);
    }
  }
}
