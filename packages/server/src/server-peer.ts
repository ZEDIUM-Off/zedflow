import type { ZedflowClient } from '@zf/client';
import type { Limits } from './options.ts';
import { invoke, validateCall } from './host-calls.ts';
import {
  optionalMethods,
  PROTOCOL_VERSION,
  request,
  RpcError,
  type Method,
  type Request,
} from './protocol.ts';
import { RequestBudget } from './request-budget.ts';
import { ServerSubscriptions } from './server-subscriptions.ts';
import type { Wire } from './wire.ts';

export class ServerPeer {
  readonly #host: ZedflowClient;
  readonly #wire: Wire;
  readonly #limits: Limits;
  readonly #budget: RequestBudget;
  readonly #subscriptions: ServerSubscriptions;
  readonly #pending = new Map<string | number, ReturnType<typeof setTimeout>>();
  #initialized = false;
  readonly #handshakeTimer: ReturnType<typeof setTimeout>;

  public constructor(
    host: ZedflowClient,
    wire: Wire,
    limits: Limits,
    budget = new RequestBudget(limits.maxPending),
  ) {
    this.#host = host;
    this.#wire = wire;
    this.#limits = limits;
    this.#budget = budget;
    this.#subscriptions = new ServerSubscriptions(host, wire, limits);
    this.#handshakeTimer = setTimeout(wire.close, limits.timeoutMs);
    wire.receive = this.#receive;
    wire.malformed = () => this.#error(null, new RpcError(-32700, 'Parse error'));
    void wire.closed.then(() => {
      clearTimeout(this.#handshakeTimer);
      for (const timer of this.#pending.values()) {
        clearTimeout(timer);
      }
      this.#pending.clear();
    });
  }
  readonly #receive = (value: unknown): void => {
    const parsed = request.safeParse(value);
    if (!parsed.success) {
      this.#error(null, new RpcError(-32600, 'Invalid request'));
      return;
    }
    const call = parsed.data;
    if (this.#pending.has(call.id) || this.#pending.size >= this.#limits.maxPending) {
      this.#wire.close();
      return;
    }
    this.#pending.set(call.id, setTimeout(this.#wire.close, this.#limits.timeoutMs));
    void this.#respond(call);
  };
  async #respond(call: Request): Promise<void> {
    try {
      const method = validateCall(call.method, call.params);
      const result = await this.#execute(method, call.params);
      if (!this.#wire.trySend({ jsonrpc: '2.0', id: call.id, result })) {
        throw new RpcError(-32003, 'Result too large');
      }
    } catch (error) {
      this.#error(call.id, error);
    } finally {
      clearTimeout(this.#pending.get(call.id));
      this.#pending.delete(call.id);
    }
  }
  async #execute(method: Method, params: unknown): Promise<unknown> {
    if (method === 'initialize') {
      return this.#initialize();
    }
    if (!this.#initialized) {
      throw new RpcError(-32002, 'Initialize first');
    }
    if (method === 'run/unsubscribe') {
      this.#subscriptions.stop((params as { subscriptionId: string }).subscriptionId);
      return {};
    }
    return this.#hostCall(method, params);
  }
  async #hostCall(method: Method, params: unknown): Promise<unknown> {
    if (!this.#budget.acquire()) {
      throw new RpcError(-32005, 'Host busy');
    }
    try {
      if (method === 'run/subscribe') {
        const target = params as { projectId: string; runId: string; subscriptionId: string };
        return await this.#subscriptions.start(
          { projectId: target.projectId, runId: target.runId },
          target.subscriptionId,
        );
      }
      return await invoke(this.#host, method, params);
    } finally {
      // Disconnecting releases observers, but not capacity for unsettled host work.
      this.#budget.release();
    }
  }
  #initialize(): Promise<unknown> {
    if (this.#initialized) {
      throw new RpcError(-32600, 'Already initialized');
    }
    this.#initialized = true;
    clearTimeout(this.#handshakeTimer);
    return Promise.resolve({
      protocolVersion: PROTOCOL_VERSION,
      capabilities: optionalMethods.filter((name) => typeof this.#host[name] === 'function'),
    });
  }
  #error(id: string | number | null, error: unknown): void {
    const safe = error instanceof RpcError ? error : new RpcError(-32000, 'Host operation failed');
    this.#wire.send({ jsonrpc: '2.0', id, error: { code: safe.code, message: safe.message } });
  }
}
