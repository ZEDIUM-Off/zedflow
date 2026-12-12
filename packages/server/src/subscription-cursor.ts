import type { RunTarget, RunUpdate, RunView } from '@zf/client';

/** Snapshot revisions may skip; notification sequence numbers must not. */
export class SubscriptionCursor {
  readonly #target: RunTarget;
  #version = -1;
  #sequence = 0;

  public constructor(target: RunTarget) {
    this.#target = target;
  }
  public get initialized(): boolean {
    return this.#version >= 0;
  }
  public accept(update: RunUpdate, sequence = this.#sequence + 1): number {
    if (
      !Number.isSafeInteger(sequence) ||
      sequence !== this.#sequence + 1 ||
      update.type === 'gap'
    ) {
      throw new Error('Subscription requires resynchronization');
    }
    if (!this.initialized && update.type !== 'snapshot') {
      throw new Error('Missing initial snapshot');
    }
    if (update.type === 'snapshot') {
      this.#snapshot(update.view);
    }
    this.#sequence = sequence;
    return sequence;
  }
  #snapshot(view: RunView): void {
    if (
      view.projectId !== this.#target.projectId ||
      view.runId !== this.#target.runId ||
      !Number.isSafeInteger(view.version) ||
      view.version <= this.#version
    ) {
      throw new Error('Invalid snapshot identity or revision');
    }
    this.#version = view.version;
  }
}
