import type { RunTarget, RunUpdate, Unsubscribe } from '@zf/client';
import type { Limits } from './options.ts';
import { notification, parse } from './protocol.ts';
import type { RemoteRequests } from './remote-requests.ts';
import type { Wire } from './wire.ts';
import { SubscriptionCursor } from './subscription-cursor.ts';

interface Observer {
  readonly cursor: SubscriptionCursor;
  readonly receive: (update: RunUpdate) => void;
  active: boolean;
  failure: Error | undefined;
}
interface UpdateParams {
  readonly subscriptionId: string;
  readonly sequence: number;
  readonly update: RunUpdate;
}

export class RemoteSubscriptions {
  readonly #rpc: RemoteRequests;
  readonly #wire: Wire;
  readonly #limit: number;
  readonly #entries = new Map<string, Observer>();
  #id = 0;

  public constructor(rpc: RemoteRequests, wire: Wire, limits: Limits) {
    this.#rpc = rpc;
    this.#wire = wire;
    this.#limit = limits.maxSubscriptions;
    rpc.notification = this.#receive;
    void wire.closed.then(() => {
      for (const entry of this.#entries.values()) {
        this.#gap(entry);
      }
      this.#entries.clear();
    });
  }
  public readonly subscribe = async (
    target: RunTarget,
    receive: (update: RunUpdate) => void,
  ): Promise<Unsubscribe> => {
    if (this.#entries.size >= this.#limit) {
      throw new Error('Subscription limit');
    }
    const id = String(++this.#id);
    const entry: Observer = {
      cursor: new SubscriptionCursor(target),
      receive,
      active: true,
      failure: undefined,
    };
    this.#entries.set(id, entry);
    try {
      const result = await this.#rpc.call<{ subscriptionId: string }>('run/subscribe', {
        ...target,
        subscriptionId: id,
      });
      this.#attached(id, entry, result.subscriptionId);
      return () => this.#stop(id, entry);
    } catch (error) {
      if (entry.active) {
        this.#entries.delete(id);
      }
      throw error;
    }
  };
  readonly #receive = (params: unknown): void => {
    const { subscriptionId, sequence, update } = parse<UpdateParams>(
      notification.shape.params,
      params,
    );
    const entry = this.#entries.get(subscriptionId);
    if (!entry) {
      this.#wire.close();
      return;
    }
    entry.cursor.accept(update, sequence);
    if (entry.active) {
      try {
        entry.receive(update);
      } catch (error) {
        entry.failure = error instanceof Error ? error : new Error('ZCP observer failed');
        this.#stop(subscriptionId, entry);
      }
    }
  };
  #attached(id: string, entry: Observer, actual: string): void {
    if (entry.failure) {
      throw entry.failure;
    }
    if (actual !== id || !entry.cursor.initialized) {
      this.#wire.close();
      throw new Error('Missing initial snapshot or mismatched subscription');
    }
  }
  #stop(id: string, entry: Observer): void {
    if (!entry.active) {
      return;
    }
    entry.active = false;
    void this.#rpc
      .call('run/unsubscribe', { subscriptionId: id })
      .then(() => {
        this.#entries.delete(id);
      })
      .catch(() => this.#wire.close());
  }
  #gap(entry: Observer): void {
    if (entry.active) {
      try {
        entry.receive({ type: 'gap', dropped: 1 });
      } catch {
        /* Observer failure is local. */
      }
    }
  }
}
