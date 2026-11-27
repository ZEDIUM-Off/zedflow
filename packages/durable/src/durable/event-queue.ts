import type { AnyEventObject } from 'xstate';
import { DurableExecutionCancelledError } from 'xstate/durable';

interface EventWaiter {
  readonly resolve: (event: AnyEventObject) => void;
  readonly reject: (error: Error) => void;
}

export class EventQueue {
  readonly #queue: AnyEventObject[] = [];
  readonly #waiters: EventWaiter[] = [];
  #aborted = false;

  public constructor(signal?: AbortSignal) {
    if (signal?.aborted) {
      this.#aborted = true;
    } else if (signal !== undefined) {
      signal.addEventListener(
        'abort',
        () => {
          this.abort();
        },
        { once: true },
      );
    }
  }

  public get size(): number {
    return this.#queue.length;
  }

  public get isAborted(): boolean {
    return this.#aborted;
  }

  public push(event: AnyEventObject): void {
    if (this.#aborted) {
      return;
    }
    const waiter = this.#waiters.shift();
    if (waiter !== undefined) {
      waiter.resolve(event);
      return;
    }
    this.#queue.push(event);
  }

  public take(): Promise<AnyEventObject> {
    if (this.#aborted) {
      return Promise.reject(new DurableExecutionCancelledError());
    }
    const queued = this.#queue.shift();
    if (queued !== undefined) {
      return Promise.resolve(queued);
    }
    return new Promise<AnyEventObject>((resolve, reject) => {
      this.#waiters.push({ resolve, reject });
    });
  }

  public abort(): void {
    if (this.#aborted) {
      return;
    }
    this.#aborted = true;
    const error = new DurableExecutionCancelledError();
    for (const waiter of this.#waiters.splice(0)) {
      waiter.reject(error);
    }
  }
}
