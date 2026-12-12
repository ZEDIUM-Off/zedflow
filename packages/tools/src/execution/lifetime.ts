import type { CodemodeErrorKind } from '@earendil-works/pi-codemode';
import { RunInterrupted } from './interruption.ts';

/** Owns the deadline across journal I/O, VM startup and host effects, not just VM computation. */
export class ExecutionLifetime {
  readonly #controller = new AbortController();
  readonly #external: AbortSignal;
  readonly #timer: ReturnType<typeof setTimeout>;

  public constructor(signal: AbortSignal, timeoutMs: number) {
    this.#external = signal;
    this.#timer = setTimeout(() => this.stop('timeout', 'Code execution timed out'), timeoutMs);
    signal.addEventListener('abort', this.#onAbort, { once: true });
    if (signal.aborted) {
      this.#onAbort();
    }
  }

  public get signal(): AbortSignal {
    return this.#controller.signal;
  }

  readonly #onAbort = (): void => this.stop('aborted', 'Code execution aborted');

  public stop(kind: CodemodeErrorKind, message: string): void {
    if (!this.signal.aborted) {
      this.#controller.abort(new RunInterrupted(kind, message));
    }
  }

  public check(): void {
    if (this.signal.aborted) {
      throw this.signal.reason;
    }
  }

  public async wait<T>(operation: Promise<T>): Promise<T> {
    let rejectAbort: (() => void) | undefined;
    const interrupted = new Promise<never>((_resolve, reject) => {
      rejectAbort = () => reject(this.signal.reason);
      this.signal.addEventListener('abort', rejectAbort, { once: true });
      if (this.signal.aborted) {
        rejectAbort();
      }
    });
    try {
      return await Promise.race([operation, interrupted]);
    } finally {
      if (rejectAbort !== undefined) {
        this.signal.removeEventListener('abort', rejectAbort);
      }
    }
  }

  public dispose(): void {
    clearTimeout(this.#timer);
    this.#external.removeEventListener('abort', this.#onAbort);
    this.stop('aborted', 'Code execution finished');
  }
}
