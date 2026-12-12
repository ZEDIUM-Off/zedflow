import type { Unsubscribe } from '../../src/index.ts';

/** A synchronous observable value used as a real source for primitive tests. */
export class Cell<T> {
  #value: T;
  readonly #listeners = new Set<(value: T) => void>();
  #connections = 0;
  #disconnections = 0;

  public constructor(value: T) {
    this.#value = value;
  }
  public get readers(): number {
    return this.#listeners.size;
  }
  public get connections(): number {
    return this.#connections;
  }
  public get disconnections(): number {
    return this.#disconnections;
  }
  public get = (): T => this.#value;
  public subscribe = (receive: (value: T) => void): Unsubscribe => {
    this.#connections++;
    this.#listeners.add(receive);
    receive(this.#value);
    return () => {
      this.#disconnections++;
      this.#listeners.delete(receive);
    };
  };
  public set(value: T): void {
    this.#value = value;
    const listeners = [...this.#listeners];
    for (const receive of listeners) {
      receive(value);
    }
  }
}
