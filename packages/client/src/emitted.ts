import type { Unsubscribe } from './readable.ts';
import { StreamReader, type StreamFrame, type StreamOptions } from './stream-reader.ts';

/**
 * Typed transient emissions, separate from current state, finite queries, or history.
 * Callbacks run synchronously; use bounded streams for asynchronous/slow consumers.
 */
export interface EmittedEvents<Event extends { readonly type: string }> {
  readonly subscribe: (listener: (event: Event) => void) => Unsubscribe;
  readonly on: <Type extends Event['type']>(
    type: Type,
    listener: (event: Extract<Event, { readonly type: Type }>) => void,
  ) => Unsubscribe;
  /** Each reader is lazy, independently bounded, and must be returned/aborted when unused. */
  readonly stream: (
    options?: StreamOptions,
  ) => AsyncIterableIterator<StreamFrame<Event>, undefined>;
}

/** Shares one emitted-event source across callbacks and independently buffered readers. */
export const createEmittedEvents = <Event extends { readonly type: string }>(
  subscribe: (receive: (event: Event) => void) => Unsubscribe,
): EmittedEvents<Event> => new EmissionHub(subscribe);

class EmissionHub<Event extends { readonly type: string }> implements EmittedEvents<Event> {
  readonly #connect: (receive: (event: Event) => void) => Unsubscribe;
  readonly #listeners = new Set<(event: Event) => void>();
  #stop: Unsubscribe | undefined;

  public constructor(connect: (receive: (event: Event) => void) => Unsubscribe) {
    this.#connect = connect;
  }

  public subscribe = (listener: (event: Event) => void): Unsubscribe => {
    const receive = (event: Event): void => listener(event);
    this.#listeners.add(receive);
    try {
      this.#stop ??= this.#connect(this.#publish);
    } catch (error) {
      this.#listeners.delete(receive);
      throw error;
    }
    return () => {
      this.#listeners.delete(receive);
      if (this.#listeners.size === 0) {
        this.#stop?.();
        this.#stop = undefined;
      }
    };
  };

  public on = <Type extends Event['type']>(
    type: Type,
    listener: (event: Extract<Event, { readonly type: Type }>) => void,
  ): Unsubscribe =>
    this.subscribe((event) => {
      if (event.type === type) {
        // TypeScript does not narrow a generic discriminated union by a generic key.
        listener(event as Extract<Event, { readonly type: Type }>);
      }
    });

  public stream = (
    options: StreamOptions = {},
  ): AsyncIterableIterator<StreamFrame<Event>, undefined> =>
    new StreamReader(this.subscribe, options);

  readonly #publish = (event: Event): void => {
    const errors: unknown[] = [];
    const listeners = [...this.#listeners];
    for (const listener of listeners) {
      if (!this.#listeners.has(listener)) {
        continue;
      }
      try {
        listener(event);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Emitted-event subscriber failed');
    }
  };
}
