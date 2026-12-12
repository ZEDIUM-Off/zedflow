import type { Limits } from './options.ts';
import { validateIdentity } from './host-calls.ts';
import {
  notification,
  request,
  requests,
  response,
  results,
  RpcError,
  type Method,
} from './protocol.ts';
import type { Wire } from './wire.ts';

interface Pending {
  readonly method: Method;
  readonly params: unknown;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export class RemoteRequests {
  readonly #wire: Wire;
  readonly #limits: Limits;
  readonly #pending = new Map<number, Pending>();
  #id = 0;
  public notification: (params: unknown) => void = () => {};

  public constructor(wire: Wire, limits: Limits) {
    this.#wire = wire;
    this.#limits = limits;
    wire.receive = this.#receive;
    void wire.closed.then(() => {
      for (const entry of this.#pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('ZCP connection closed; reconnect and resubscribe'));
      }
      this.#pending.clear();
    });
  }
  public async call<T>(method: Method, params: unknown): Promise<T> {
    requests[method].parse(params);
    if (this.#wire.ended) {
      throw new Error('ZCP connection closed');
    }
    if (this.#pending.size >= this.#limits.maxPending) {
      throw new Error('Pending request limit');
    }
    const id = ++this.#id;
    request.parse({ jsonrpc: '2.0', id, method, params });
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, {
        method,
        params,
        resolve: (value) => resolve(value as T),
        reject,
        timer: setTimeout(this.#wire.close, this.#limits.timeoutMs),
      });
      this.#wire.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  readonly #receive = (value: unknown): void => {
    const update = notification.safeParse(value);
    if (update.success) {
      this.notification(update.data.params);
      return;
    }
    const parsed = response.safeParse(value);
    if (!parsed.success) {
      this.#wire.close();
      return;
    }
    this.#response(parsed.data);
  };
  #response(message: ReturnType<typeof response.parse>): void {
    const entry = this.#pending.get(message.id);
    if (!entry) {
      this.#wire.close();
      return;
    }
    this.#pending.delete(message.id);
    clearTimeout(entry.timer);
    this.#settle(entry, message);
  }
  #settle(entry: Pending, message: ReturnType<typeof response.parse>): void {
    if ('error' in message) {
      entry.reject(new RpcError(message.error.code, message.error.message));
      return;
    }
    try {
      results[entry.method].parse(message.result);
      validateIdentity(entry.method, entry.params, message.result);
      entry.resolve(message.result);
    } catch {
      entry.reject(new Error('Invalid ZCP result'));
      this.#wire.close();
    }
  }
}
