import { createEmittedEvents, type EmittedEvents } from './emitted.ts';
import type { RunTarget, RunUpdate, RunView, ZedflowClient } from './endpoint.ts';
import { createReadable, type Readable, type Unsubscribe } from './readable.ts';

export interface RunConnection {
  readonly view: Readable<RunView>;
  readonly updates: EmittedEvents<RunUpdate>;
  readonly disconnect: Unsubscribe;
}

/** Optional observer receives the initial snapshot and fragments even before subscribe resolves. */
export const connectRun = async (
  client: ZedflowClient,
  target: RunTarget,
  observe?: (update: RunUpdate) => void,
): Promise<RunConnection> => {
  const connection = new RunObserver(target, observe);
  const unsubscribe = await client.subscribe(target, connection.receive);
  try {
    return connection.open(unsubscribe);
  } catch (error) {
    unsubscribe();
    throw error;
  }
};

class RunObserver {
  readonly #target: RunTarget;
  #current: RunView | undefined;
  readonly #lifetime = new AbortController();
  #invalid: Error | undefined;
  #publish: ((update: RunUpdate) => void) | undefined;
  readonly #updates = createEmittedEvents<RunUpdate>((publish) => {
    this.#publish = publish;
    return () => {
      this.#publish = undefined;
    };
  }, this.#lifetime.signal);

  public constructor(target: RunTarget, observe?: (update: RunUpdate) => void) {
    this.#target = target;
    if (observe) {
      const stop = this.#updates.subscribe(observe);
      this.#lifetime.signal.addEventListener('abort', stop, { once: true });
    }
  }

  public readonly receive = (update: RunUpdate): void => {
    if (this.#lifetime.signal.aborted || this.#invalid) {
      return;
    }
    if (!this.#current && update.type !== 'snapshot') {
      this.#fail('Missing initial run snapshot');
      return;
    }
    if (update.type !== 'snapshot' || this.#accept(update.view)) {
      this.#publish?.(update);
    }
  };

  #accept(view: RunView): boolean {
    const { projectId, runId, version } = view;
    if (projectId !== this.#target.projectId || runId !== this.#target.runId) {
      this.#fail('Mismatched run subscription');
      return false;
    }
    if (!Number.isSafeInteger(version) || version < 0) {
      this.#fail('Invalid run revision');
      return false;
    }
    if (this.#current && this.#current.version >= version) {
      return false;
    }
    this.#current = view;
    return true;
  }

  #fail(message: string): void {
    this.#invalid = new Error(message);
    this.#publish?.({ type: 'gap', dropped: 1 });
  }
  public open(stop: Unsubscribe): RunConnection {
    if (this.#invalid) {
      throw this.#invalid;
    }
    this.#read();
    return {
      view: createReadable(this.#read, (notify) =>
        this.#updates.on('snapshot', ({ view }) => notify(view)),
      ),
      updates: this.#updates,
      disconnect: () => {
        if (!this.#lifetime.signal.aborted) {
          this.#lifetime.abort();
          stop();
        }
      },
    };
  }

  readonly #read = (): RunView => {
    if (!this.#current) {
      throw new Error('Missing initial run snapshot');
    }
    return this.#current;
  };
}
