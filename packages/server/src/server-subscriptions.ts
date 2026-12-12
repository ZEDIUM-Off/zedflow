import type { RunTarget, RunUpdate, Unsubscribe, ZedflowClient } from '@zf/client';
import type { Limits } from './options.ts';
import { RpcError } from './protocol.ts';
import { assertPortable, update as updateSchema } from './values.ts';
import type { Wire } from './wire.ts';
import { SubscriptionCursor } from './subscription-cursor.ts';

interface Subscription {
  readonly cursor: SubscriptionCursor;
  stop?: Unsubscribe;
  failure?: RpcError;
}

export class ServerSubscriptions {
  readonly #host: ZedflowClient;
  readonly #wire: Wire;
  readonly #limit: number;
  readonly #entries = new Map<string, Subscription>();

  public constructor(host: ZedflowClient, wire: Wire, limits: Limits) {
    this.#host = host;
    this.#wire = wire;
    this.#limit = limits.maxSubscriptions;
    void wire.closed.then(() => this.close());
  }
  public async start(
    target: RunTarget,
    subscriptionId: string,
  ): Promise<{ subscriptionId: string }> {
    if (this.#entries.has(subscriptionId) || this.#entries.size >= this.#limit) {
      throw new RpcError(-32004, 'Subscription limit or duplicate id');
    }
    const entry: Subscription = { cursor: new SubscriptionCursor(target) };
    this.#entries.set(subscriptionId, entry);
    try {
      const stop = await this.#host.subscribe(target, (update) =>
        this.#receive(subscriptionId, entry, update),
      );
      this.#attach(subscriptionId, entry, stop);
      return { subscriptionId };
    } catch (error) {
      if (this.#entries.get(subscriptionId) === entry) {
        this.stop(subscriptionId);
      }
      throw error;
    }
  }
  #receive(subscriptionId: string, entry: Subscription, update: RunUpdate): void {
    if (this.#entries.get(subscriptionId) !== entry || this.#wire.ended) {
      return;
    }
    try {
      assertPortable(update);
      updateSchema.parse(update);
      this.#notify(subscriptionId, entry, update);
    } catch {
      this.#wire.close();
    }
  }
  #notify(subscriptionId: string, entry: Subscription, update: RunUpdate): void {
    const initial = !entry.cursor.initialized;
    const sequence = entry.cursor.accept(update);
    const sent = this.#wire.trySend({
      jsonrpc: '2.0',
      method: 'run/update',
      params: { subscriptionId, sequence, update },
    });
    if (!sent) {
      if (initial && !this.#wire.ended) {
        entry.failure = new RpcError(-32003, 'Result too large');
        this.stop(subscriptionId);
      } else {
        this.#wire.close();
      }
    }
  }
  #attach(id: string, entry: Subscription, stop: Unsubscribe): void {
    entry.stop = stop;
    if (this.#wire.ended || this.#entries.get(id) !== entry) {
      stop();
    } else if (!entry.cursor.initialized) {
      throw new Error('Missing initial snapshot');
    }
    if (entry.failure) {
      throw entry.failure;
    }
  }
  public stop(subscriptionId: string): void {
    const entry = this.#entries.get(subscriptionId);
    this.#entries.delete(subscriptionId);
    try {
      entry?.stop?.();
    } catch {
      /* Disposers cannot prevent other observers from being released. */
    }
  }
  public close(): void {
    for (const id of this.#entries.keys()) {
      this.stop(id);
    }
  }
}
