import type { Unsubscribe } from './readable.ts';

/** A bounded reader reports lost transient values instead of pretending to be history. */
export interface StreamFrame<T> {
  readonly value: T;
  /** Values dropped since the previous delivery to this reader. */
  readonly dropped: number;
}

/** Per-reader memory bound; overflow drops oldest buffered values. */
export interface StreamOptions {
  readonly capacity?: number;
  readonly signal?: AbortSignal;
}

/** Maximum number of values retained by one stream reader. */
export const MAX_STREAM_CAPACITY = 1024;

/** One iterator owns one queue and one subscription, connected on the first next(). */
export class StreamReader<T> implements AsyncIterableIterator<StreamFrame<T>, undefined> {
  readonly #subscribe: (receive: (value: T) => void) => Unsubscribe;
  readonly #capacity: number;
  readonly #signal: AbortSignal | undefined;
  readonly #queue: { readonly value: T }[] = [];
  #stop: Unsubscribe | undefined;
  #pending: ((result: IteratorResult<StreamFrame<T>, undefined>) => void) | undefined;
  #closed = false;
  #dropped = 0;

  public constructor(
    subscribe: (receive: (value: T) => void) => Unsubscribe,
    options: StreamOptions,
  ) {
    this.#subscribe = subscribe;
    this.#capacity = options.capacity ?? 32;
    this.#signal = options.signal;
    if (
      !Number.isSafeInteger(this.#capacity) ||
      this.#capacity < 1 ||
      this.#capacity > MAX_STREAM_CAPACITY
    ) {
      throw new RangeError(`Stream capacity must be between 1 and ${MAX_STREAM_CAPACITY}`);
    }
  }

  public [Symbol.asyncIterator](): AsyncIterableIterator<StreamFrame<T>, undefined> {
    return this;
  }

  /** Concurrent next() calls are rejected; one reader advances sequentially. */
  public next = async (): Promise<IteratorResult<StreamFrame<T>, undefined>> => {
    if (this.#pending) {
      throw new Error('A stream reader supports one pending next()');
    }
    this.#connect();
    if (this.#closed) {
      return { done: true, value: undefined };
    }
    const queued = this.#queue.shift();
    if (queued) {
      return { done: false, value: this.#frame(queued.value) };
    }
    return new Promise((resolve) => {
      this.#pending = resolve;
    });
  };

  /** Also used by for-await break and AbortSignal; resolves a pending read as done. */
  public return = async (): Promise<IteratorResult<StreamFrame<T>, undefined>> => {
    this.#close();
    return { done: true, value: undefined };
  };

  #connect(): void {
    if (this.#stop || this.#closed) {
      return;
    }
    if (this.#signal?.aborted) {
      this.#close();
      return;
    }
    this.#signal?.addEventListener('abort', this.#close, { once: true });
    try {
      this.#attach(this.#subscribe(this.#receive));
    } catch (error) {
      this.#close();
      throw error;
    }
  }

  #attach(stop: Unsubscribe): void {
    if (this.#closed) {
      stop();
    } else {
      this.#stop = stop;
    }
  }

  readonly #receive = (value: T): void => {
    if (this.#closed) {
      return;
    }
    if (this.#pending) {
      const resolve = this.#pending;
      this.#pending = undefined;
      resolve({ done: false, value: this.#frame(value) });
      return;
    }
    if (this.#queue.length === this.#capacity) {
      this.#queue.shift();
      this.#dropped++;
    }
    this.#queue.push({ value });
  };

  #frame(value: T): StreamFrame<T> {
    const frame = { value, dropped: this.#dropped };
    this.#dropped = 0;
    return frame;
  }

  readonly #close = (): void => {
    this.#closed = true;
    const stop = this.#stop;
    this.#stop = undefined;
    this.#signal?.removeEventListener('abort', this.#close);
    this.#queue.length = 0;
    this.#pending?.({ done: true, value: undefined });
    this.#pending = undefined;
    stop?.();
  };
}
