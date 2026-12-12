import type { AnyActorLogic, AnyEventObject, EventFromLogic } from 'xstate';
import type { DurableCheckpoint, DurableSnapshot } from 'xstate/durable';
import type { RunStatus } from '../trace/run-index.ts';
import { LiveConnection } from './live-connection.ts';
import type {
  LiveEventReceipt,
  LiveRunConnection,
  LiveRunSnapshot,
  LiveSendOptions,
} from './live-contract.ts';
import { LiveEventQueue } from './live-event-queue.ts';
import { readSnapshotStatus } from './run-store.ts';

const notifyListener = <TLogic extends AnyActorLogic>(
  listener: (view: LiveRunSnapshot<TLogic>) => void,
  view: LiveRunSnapshot<TLogic>,
): void => {
  try {
    listener(view);
  } catch {
    // Host observer failures must not interrupt the execution's single writer.
  }
};

export class LiveRun<TLogic extends AnyActorLogic> {
  public readonly events: LiveEventQueue;
  readonly #listeners = new Set<(view: LiveRunSnapshot<TLogic>) => void>();
  readonly #abort: () => void;
  #view: LiveRunSnapshot<TLogic> = { revision: 0, phase: 'opening' };
  #ended = false;

  public constructor(
    capacity: number,
    enqueue: (token: AnyEventObject) => void,
    abort: () => void,
  ) {
    this.events = new LiveEventQueue(capacity, enqueue);
    this.#abort = abort;
  }

  public attach(): LiveRunConnection<TLogic> {
    return new LiveConnection(this);
  }

  public getSnapshot(): LiveRunSnapshot<TLogic> {
    return this.#view;
  }

  public subscribe(listener: (view: LiveRunSnapshot<TLogic>) => void): () => void {
    if (!this.#ended) {
      this.#listeners.add(listener);
    }
    notifyListener(listener, this.#view);
    return () => this.#listeners.delete(listener);
  }

  public send(event: EventFromLogic<TLogic>, options: LiveSendOptions): LiveEventReceipt {
    return this.events.send(event, options.requestId);
  }

  public cancel(): void {
    if (
      !this.#ended &&
      (this.#view.snapshot === undefined || readSnapshotStatus(this.#view.snapshot) === 'active')
    ) {
      this.events.end('cancelled');
      this.#abort();
    }
  }

  public publish(snapshot: DurableSnapshot<TLogic>, checkpoint: DurableCheckpoint): void {
    this.#view = { revision: this.#view.revision + 1, phase: 'running', snapshot, checkpoint };
    this.#notify();
  }

  public end(phase: RunStatus | 'failed'): void {
    this.#ended = true;
    this.events.end(phase === 'stopped' ? 'cancelled' : phase === 'failed' ? 'failed' : 'ended');
    this.#view = { ...this.#view, revision: this.#view.revision + 1, phase };
    this.#notify();
    this.#listeners.clear();
  }

  #notify(): void {
    const listeners = [...this.#listeners];
    const view = this.#view;
    for (const listener of listeners) {
      notifyListener(listener, view);
    }
  }
}
