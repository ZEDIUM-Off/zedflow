import type { AnyActorLogic, EventFromLogic } from 'xstate';
import type {
  LiveEventReceipt,
  LiveRunConnection,
  LiveRunSnapshot,
  LiveRunSource,
  LiveSendOptions,
} from './live-contract.ts';

export class LiveConnection<TLogic extends AnyActorLogic> implements LiveRunConnection<TLogic> {
  readonly #source: LiveRunSource<TLogic>;
  readonly #subscriptions = new Set<() => void>();
  #disconnected = false;

  public constructor(source: LiveRunSource<TLogic>) {
    this.#source = source;
  }

  public getSnapshot(): LiveRunSnapshot<TLogic> {
    return this.#source.getSnapshot();
  }

  public subscribe(listener: (view: LiveRunSnapshot<TLogic>) => void): () => void {
    this.#assertConnected();
    const unsubscribe = this.#source.subscribe((view) => {
      if (!this.#disconnected) {
        listener(view);
      }
    });
    const remove = (): void => {
      unsubscribe();
      this.#subscriptions.delete(remove);
    };
    this.#subscriptions.add(remove);
    if (this.#disconnected) {
      remove();
    }
    return remove;
  }

  public send(event: EventFromLogic<TLogic>, options: LiveSendOptions): LiveEventReceipt {
    this.#assertConnected();
    return this.#source.send(event, options);
  }

  public cancel(): void {
    this.#assertConnected();
    this.#source.cancel();
  }

  public disconnect(): void {
    this.#disconnected = true;
    for (const unsubscribe of this.#subscriptions) {
      unsubscribe();
    }
  }

  #assertConnected(): void {
    if (this.#disconnected) {
      throw new Error('Live connection is disconnected');
    }
  }
}
