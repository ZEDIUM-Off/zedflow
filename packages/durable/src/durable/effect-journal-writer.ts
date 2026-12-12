import type { CheckpointBackend, EffectJournalEvent } from '../backends/contract.ts';

export class EffectJournalWriter {
  readonly #backend: CheckpointBackend;
  readonly #runId: string;
  #tail: Promise<void> = Promise.resolve();
  #error: unknown;
  #closed = false;

  public constructor(backend: CheckpointBackend, runId: string) {
    this.#backend = backend;
    this.#runId = runId;
  }

  public get isClosed(): boolean {
    return this.#closed;
  }

  public append(event: EffectJournalEvent): Promise<void> {
    if (this.#closed) {
      return Promise.resolve();
    }
    const next = this.#tail.then(async () => {
      if (this.#error !== undefined) {
        throw this.#error;
      }
      await this.#backend.appendEffectEvent(this.#runId, event);
    });
    this.#tail = next.catch((error: unknown) => {
      this.#error ??= error;
    });
    return next;
  }

  public async close(): Promise<void> {
    this.#closed = true;
    await this.flush();
  }

  public async flush(): Promise<void> {
    await this.#tail;
    if (this.#error !== undefined) {
      throw this.#error;
    }
  }
}
