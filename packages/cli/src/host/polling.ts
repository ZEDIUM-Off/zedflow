import type { RunTarget, Unsubscribe } from '@zf/client';

interface Poll {
  readers: number;
  readonly timer: ReturnType<typeof setInterval>;
}

/** Historical readers share one poller; live owners publish checkpoint notifications directly. */
export class RunPolling {
  readonly #polls = new Map<string, Poll>();
  readonly #active: ReadonlySet<string>;
  readonly #read: (target: RunTarget) => Promise<unknown>;

  public constructor(active: ReadonlySet<string>, read: (target: RunTarget) => Promise<unknown>) {
    this.#active = active;
    this.#read = read;
  }

  public watch(target: RunTarget): Unsubscribe {
    const poll = this.#polls.get(target.runId) ?? this.#create(target);
    poll.readers += 1;
    let removed = false;
    return () => {
      if (!removed) {
        removed = true;
        poll.readers -= 1;
        if (poll.readers === 0) {
          clearInterval(poll.timer);
          this.#polls.delete(target.runId);
        }
      }
    };
  }

  #create(target: RunTarget): Poll {
    let pending = false;
    const timer = setInterval(() => {
      if (!pending && !this.#active.has(target.runId)) {
        pending = true;
        void this.#read(target)
          .catch(() => undefined)
          .finally(() => {
            pending = false;
          });
      }
    }, 100);
    timer.unref();
    const poll = { timer, readers: 0 };
    this.#polls.set(target.runId, poll);
    return poll;
  }
}
