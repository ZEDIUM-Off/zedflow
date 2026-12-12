import type { ActorSnapshot, ActorSource } from './actor-source.ts';
import { createReadable, type Readable, type Unsubscribe } from './readable.ts';

/** Owns version validation and authoritative refresh, not actor execution. */
export class SnapshotFeed<State, Event, Emitted, Data> {
  readonly #source: ActorSource<State, Event, Emitted, Data>;
  readonly #listeners = new Set<(snapshot: ActorSnapshot<State, Data>) => void>();
  #latest: ActorSnapshot<State, Data> | undefined;
  public readonly value: Readable<ActorSnapshot<State, Data>>;

  public constructor(source: ActorSource<State, Event, Emitted, Data>) {
    this.#source = source;
    this.value = createReadable(this.#get, this.#subscribe);
  }

  /** A refresh can overlap live updates; only a newer version is accepted. */
  public resync = async (): Promise<ActorSnapshot<State, Data>> => {
    const snapshot = await (this.#source.resync?.() ?? this.#source.getSnapshot());
    const latest = this.#accept(snapshot);
    for (const receive of this.#listeners) {
      receive(latest);
    }
    return latest;
  };

  readonly #get = (): ActorSnapshot<State, Data> => this.#accept(this.#source.getSnapshot());

  readonly #subscribe = (receive: (snapshot: ActorSnapshot<State, Data>) => void): Unsubscribe => {
    this.#listeners.add(receive);
    let stop: Unsubscribe | undefined;
    const release = (): void => {
      this.#listeners.delete(receive);
      stop?.();
    };
    try {
      stop = this.#source.subscribe((snapshot) => receive(this.#accept(snapshot)));
      // Some sources change during attachment without emitting an initial snapshot.
      receive(this.#get());
      return release;
    } catch (error) {
      release();
      throw error;
    }
  };

  #accept(snapshot: ActorSnapshot<State, Data>): ActorSnapshot<State, Data> {
    if (!Number.isSafeInteger(snapshot.version) || snapshot.version < 0) {
      throw new RangeError('Snapshot version must be a nonnegative safe integer');
    }
    if (!this.#latest || snapshot.version > this.#latest.version) {
      this.#latest = snapshot;
    }
    return this.#latest;
  }
}
