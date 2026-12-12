/** Idempotently releases a subscription owned by the caller. */
export type Unsubscribe = () => void;

/** A synchronous readonly value. Subscriptions immediately receive the current value. */
export interface Readable<T> {
  readonly get: () => T;
  readonly subscribe: (listener: (value: T) => void) => Unsubscribe;
  readonly select: <Selected>(
    select: (value: T) => Selected,
    equals?: (left: Selected, right: Selected) => boolean,
  ) => Readable<Selected>;
}

/**
 * Shares one upstream subscription while observed, releasing it after the last reader.
 * Reads always pull fresh values, including across sibling selectors during notifications.
 * Equal notifications are suppressed, not the initial value. Reentrant updates supersede older
 * deliveries. Callbacks run synchronously; failures reach peers before propagating as AggregateError.
 */
export const createReadable = <T>(
  get: () => T,
  subscribe: (listener: (value: T) => void) => Unsubscribe,
  equals: (left: T, right: T) => boolean = Object.is,
): Readable<T> => new SharedReadable(get, subscribe, equals);

class SharedReadable<T> implements Readable<T> {
  readonly #get: () => T;
  readonly #subscribe: (listener: (value: T) => void) => Unsubscribe;
  readonly #equals: (left: T, right: T) => boolean;
  readonly #listeners = new Set<(value: T) => void>();
  #current: { value: T } | undefined;
  #stop: Unsubscribe | undefined;

  public constructor(
    get: () => T,
    subscribe: (listener: (value: T) => void) => Unsubscribe,
    equals: (left: T, right: T) => boolean,
  ) {
    this.#get = get;
    this.#subscribe = subscribe;
    this.#equals = equals;
  }

  public get = (): T => this.#get();

  public subscribe = (listener: (value: T) => void): Unsubscribe => {
    if (this.#listeners.size === 0) {
      this.#current = { value: this.#get() };
      this.#stop = this.#subscribe(this.#publish);
    }
    // Each subscription owns its own identity, even when callbacks are reused.
    const receive = (value: T): void => listener(value);
    this.#listeners.add(receive);
    try {
      receive(this.get());
    } catch (error) {
      this.#remove(receive);
      throw error;
    }
    return () => this.#remove(receive);
  };

  public select = <Selected>(
    select: (value: T) => Selected,
    equals: (left: Selected, right: Selected) => boolean = Object.is,
  ): Readable<Selected> =>
    createReadable(
      () => select(this.get()),
      (receive) => this.subscribe((value) => receive(select(value))),
      equals,
    );

  readonly #publish = (value: T): void => {
    if (this.#current && this.#equals(this.#current.value, value)) {
      return;
    }
    this.#current = { value };
    this.#notify(this.#current);
  };

  #notify(current: { value: T }): void {
    const errors: unknown[] = [];
    // Snapshot membership: readers added during delivery already receive an initial value.
    const listeners = [...this.#listeners];
    for (const receive of listeners) {
      if (this.#current !== current) {
        break;
      }
      if (!this.#listeners.has(receive)) {
        continue;
      }
      try {
        receive(current.value);
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, 'Readable subscriber failed');
    }
  }

  #remove(receive: (value: T) => void): void {
    this.#listeners.delete(receive);
    if (this.#listeners.size === 0) {
      const stop = this.#stop;
      this.#stop = undefined;
      this.#current = undefined;
      stop?.();
    }
  }
}
