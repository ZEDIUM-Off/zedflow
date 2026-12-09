import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export type TraceAppend = (filePath: string, chunk: string) => Promise<void>;

export class TraceBatchWriter {
  readonly #filePath: string;
  readonly #append: TraceAppend;
  #pending: string[] = [];
  #scheduled = false;
  #dirCreated = false;
  #tail: Promise<void> = Promise.resolve();
  #error: unknown;

  public constructor(filePath: string, append?: TraceAppend) {
    this.#filePath = filePath;
    this.#append = append ?? ((file, chunk) => this.#appendDisk(file, chunk));
  }

  public enqueue(line: string): void {
    this.#pending.push(line);
    if (!this.#scheduled) {
      this.#scheduled = true;
      queueMicrotask(() => this.#drain());
    }
  }

  public async flush(): Promise<void> {
    this.#drain();
    await this.#tail;
    if (this.#error !== undefined) {
      const error = this.#error;
      this.#error = undefined;
      throw error;
    }
  }

  #drain(): void {
    this.#scheduled = false;
    if (this.#pending.length === 0) {
      return;
    }
    const chunk = this.#pending.join('');
    this.#pending = [];
    this.#tail = this.#tail
      .then(() => this.#append(this.#filePath, chunk))
      .catch((error: unknown) => {
        this.#error ??= error;
      });
  }

  async #appendDisk(file: string, chunk: string): Promise<void> {
    if (!this.#dirCreated) {
      await mkdir(dirname(file), { recursive: true });
      this.#dirCreated = true;
    }
    await appendFile(file, chunk, 'utf8');
  }
}
