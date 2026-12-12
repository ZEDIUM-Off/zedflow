import type { AnyEventObject } from 'xstate';
import type { LiveEventReceipt, LiveEventResult } from './live-contract.ts';

export interface LiveEventRequest {
  readonly event: AnyEventObject;
  readonly receipt: LiveEventReceipt;
  readonly resolve: (result: LiveEventResult) => void;
}

export const declinedReceipt = (
  requestId: string,
  status: LiveEventResult['status'],
): LiveEventReceipt => ({
  requestId,
  accepted: false,
  persisted: false,
  completion: Promise.resolve({ status, persisted: false }),
});

/** Control tokens share the adapter FIFO but never reach machine transitions or checkpoints. */
export class LiveEventQueue {
  readonly #pending = new Map<AnyEventObject, LiveEventRequest>();
  readonly #requests = new Map<string, LiveEventRequest>();
  readonly #completed = new Map<string, LiveEventReceipt>();
  readonly #capacity: number;
  readonly #enqueue: (token: AnyEventObject) => void;
  #ended: 'ended' | 'cancelled' | 'failed' | undefined;

  public constructor(capacity: number, enqueue: (token: AnyEventObject) => void) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) {
      throw new Error('liveEventCapacity must be a positive safe integer');
    }
    this.#capacity = capacity;
    this.#enqueue = enqueue;
  }

  public send(event: AnyEventObject, requestId: string): LiveEventReceipt {
    if (requestId.length === 0) {
      throw new Error('Live events require a non-empty requestId');
    }
    const existing = this.#requests.get(requestId)?.receipt ?? this.#completed.get(requestId);
    if (existing !== undefined) {
      return existing;
    }
    if (this.#ended !== undefined || this.#requests.size >= this.#capacity) {
      return declinedReceipt(requestId, this.#ended ?? 'full');
    }
    return this.#accept(structuredClone(event), requestId);
  }

  public take(token: AnyEventObject): LiveEventRequest | undefined {
    const request = this.#pending.get(token);
    this.#pending.delete(token);
    return request;
  }

  public settle(request: LiveEventRequest, result: LiveEventResult): void {
    if (!this.#requests.delete(request.receipt.requestId)) {
      return;
    }
    this.#completed.set(request.receipt.requestId, request.receipt);
    if (this.#completed.size > this.#capacity) {
      const oldest = this.#completed.keys().next().value;
      if (oldest !== undefined) {
        this.#completed.delete(oldest);
      }
    }
    request.resolve(result);
  }

  public cancel(): void {
    this.#ended = 'cancelled';
    for (const request of this.#pending.values()) {
      this.settle(request, { status: 'cancelled', persisted: false });
    }
    this.#pending.clear();
  }

  public end(status: 'ended' | 'cancelled' | 'failed'): void {
    this.#ended = status;
    for (const request of this.#requests.values()) {
      this.settle(request, { status, persisted: false });
    }
    this.#pending.clear();
  }

  #accept(event: AnyEventObject, requestId: string): LiveEventReceipt {
    const deferred: { resolve: LiveEventRequest['resolve'] } = { resolve: () => undefined };
    const completion = new Promise<LiveEventResult>((done) => {
      deferred.resolve = done;
    });
    const receipt: LiveEventReceipt = { requestId, accepted: true, persisted: false, completion };
    const token = { type: 'zf.live.request' };
    const request = { event, receipt, resolve: deferred.resolve };
    this.#pending.set(token, request);
    this.#requests.set(requestId, request);
    this.#enqueue(token);
    return receipt;
  }
}
