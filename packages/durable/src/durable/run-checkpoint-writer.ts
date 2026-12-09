import type { AnyActorLogic, ExecutableEffectFrom } from 'xstate';
import type {
  DurableCheckpoint,
  DurableEffect,
  DurableExecution,
  DurableSnapshot,
} from 'xstate/durable';
import type { HostDurableAdapter } from './adapter.ts';
import type { DurableRunStore, RunIdentity } from './run-store.ts';

export class RunCheckpointWriter<TLogic extends AnyActorLogic> {
  readonly #identity: RunIdentity;
  readonly #durable: DurableExecution<TLogic>;
  readonly #adapter: HostDurableAdapter<TLogic>;
  readonly #store: DurableRunStore;

  public constructor(
    identity: RunIdentity,
    durable: DurableExecution<TLogic>,
    adapter: HostDurableAdapter<TLogic>,
    store: DurableRunStore,
  ) {
    this.#identity = identity;
    this.#durable = durable;
    this.#adapter = adapter;
    this.#store = store;
  }

  public checkpoint(snapshot: DurableSnapshot<TLogic>): DurableCheckpoint {
    this.#adapter.children?.prepare(snapshot, this.#durable.nextTransitionIndex);
    const checkpoint = this.#durable.checkpoint(snapshot, { embedChildren: true });
    return this.#adapter.children?.checkpoint(checkpoint) ?? checkpoint;
  }

  public async execute(
    snapshot: DurableSnapshot<TLogic>,
    effects: readonly DurableEffect<ExecutableEffectFrom<TLogic>>[],
  ): Promise<DurableCheckpoint> {
    const preCheckpoint = this.checkpoint(snapshot);
    await this.#store.saveCheckpoint(this.#identity, this.#durable, snapshot, preCheckpoint);
    if (this.#adapter.children !== undefined) {
      this.#adapter.children.dirty = false;
    }
    if (effects.length === 0) {
      return preCheckpoint;
    }
    this.#adapter.dirty = false;
    await this.#durable.executeEffects(effects);
    const postCheckpoint = this.checkpoint(snapshot);
    if (
      postCheckpoint.inbox.length !== preCheckpoint.inbox.length ||
      this.#adapter.children?.dirty === true ||
      this.#adapter.dirty
    ) {
      return this.#store.saveCheckpoint(this.#identity, this.#durable, snapshot, postCheckpoint);
    }
    return preCheckpoint;
  }
}
