import {
  type AnyActor,
  type AnyActorLogic,
  type EventFromLogic,
  type InputFrom,
  type InspectionEvent,
  type Snapshot,
  type Subscription,
  stopActor,
} from 'xstate';
import {
  type DurableCheckpoint,
  type DurableExecution,
  DurableExecutionCancelledError,
  type DurableSnapshot,
} from 'xstate/durable';
import type { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import type { HostDurableAdapter } from './adapter.ts';
import { RunCheckpointWriter } from './run-checkpoint-writer.ts';
import { LiveRun } from './live-run.ts';
import { checkExternalEvent } from './event-check.ts';
import { CHILD_SETTLED_EVENT } from './child-session.ts';
import type { DurableEffectJournal } from './effect-journal.ts';
import type { DurableRunStore, RunIdentity } from './run-store.ts';

export interface RunStepState<TLogic extends AnyActorLogic> {
  readonly snapshot: DurableSnapshot<TLogic>;
  readonly checkpoint: DurableCheckpoint;
}

export interface DurableRunContextOptions<TLogic extends AnyActorLogic> {
  readonly identity: RunIdentity;
  readonly durable: DurableExecution<TLogic>;
  readonly adapter: HostDurableAdapter<TLogic>;
  readonly traceSink: JsonlTraceSink;
  readonly store: DurableRunStore;
  readonly journal?: DurableEffectJournal;
  readonly waitForTimers: boolean;
  readonly liveEventCapacity?: number;
  readonly onSnapshot?: (snapshot: DurableSnapshot<TLogic>) => void;
}

const isActorCandidate = (value: unknown): value is AnyActor =>
  typeof value === 'object' &&
  value !== null &&
  'getSnapshot' in value &&
  typeof value.getSnapshot === 'function' &&
  'stop' in value &&
  typeof value.stop === 'function';

const isActiveSnapshot = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && 'status' in value && value.status === 'active';

const stopLiveChildren = (snapshot: Snapshot<unknown>): void => {
  if (
    !('children' in snapshot) ||
    typeof snapshot.children !== 'object' ||
    snapshot.children === null
  ) {
    return;
  }
  for (const child of Object.values(snapshot.children)) {
    if (isActorCandidate(child) && isActiveSnapshot(child.getSnapshot())) {
      stopActor(child);
    }
  }
};

const runInitialTransition = <TLogic extends AnyActorLogic>(
  durable: DurableExecution<TLogic>,
  input: InputFrom<TLogic> | undefined,
): ReturnType<DurableExecution<TLogic>['initialTransition']> => {
  const args = (input === undefined ? [] : [input]) as undefined extends InputFrom<TLogic>
    ? [input?: InputFrom<TLogic>]
    : [input: InputFrom<TLogic>];
  return durable.initialTransition(...args);
};

const hasPendingTimers = (adapter: HostDurableAdapter, waitForTimers: boolean): boolean =>
  waitForTimers && adapter.timers.isLive && adapter.timers.pending().length > 0;

export class DurableRunContext<TLogic extends AnyActorLogic> {
  public readonly identity: RunIdentity;
  public readonly durable: DurableExecution<TLogic>;
  public readonly adapter: HostDurableAdapter<TLogic>;
  public readonly waitForTimers: boolean;
  public readonly live: LiveRun<TLogic>;
  readonly #traceSink: JsonlTraceSink;
  readonly #store: DurableRunStore;
  readonly #journal: DurableEffectJournal | undefined;
  readonly #writer: RunCheckpointWriter<TLogic>;
  readonly #onSnapshot: ((snapshot: DurableSnapshot<TLogic>) => void) | undefined;

  public constructor(options: DurableRunContextOptions<TLogic>) {
    this.identity = options.identity;
    this.durable = options.durable;
    this.adapter = options.adapter;
    this.waitForTimers = options.waitForTimers;
    this.live = new LiveRun(
      options.liveEventCapacity ?? 128,
      (token) => this.adapter.events.push(token),
      () => this.adapter.abort(),
    );
    this.#traceSink = options.traceSink;
    this.#store = options.store;
    this.#journal = options.journal;
    this.#onSnapshot = options.onSnapshot;
    this.#writer = new RunCheckpointWriter(
      options.identity,
      options.durable,
      options.adapter,
      options.store,
    );
  }

  public async initialize(input: InputFrom<TLogic> | undefined): Promise<RunStepState<TLogic>> {
    const [snapshot, effects] = runInitialTransition(this.durable, input);
    this.#onSnapshot?.(snapshot);
    const checkpoint = await this.#writer.execute(snapshot, effects);
    return { snapshot, checkpoint };
  }

  public async restore(): Promise<RunStepState<TLogic>> {
    const saved = await this.#store.loadCheckpoint(this.identity);
    await this.#journal?.load();
    const [snapshot, restoreEffects] = this.durable.restore(saved);
    this.#onSnapshot?.(snapshot);
    this.adapter.children?.reattach(snapshot, saved);
    this.adapter.restoring = true;
    try {
      await this.durable.executeEffects(restoreEffects);
    } finally {
      this.adapter.restoring = false;
    }
    return { snapshot, checkpoint: this.#writer.checkpoint(snapshot) };
  }

  public async applyEvent(
    snapshot: DurableSnapshot<TLogic>,
    event: EventFromLogic<TLogic>,
  ): Promise<RunStepState<TLogic>> {
    const [nextSnapshot, effects] = this.durable.transition(snapshot, event);
    this.#onSnapshot?.(nextSnapshot);
    const checkpoint = await this.#writer.execute(nextSnapshot, effects);
    return { snapshot: nextSnapshot, checkpoint };
  }

  public checkEvent(
    snapshot: DurableSnapshot<TLogic>,
    event: EventFromLogic<TLogic>,
  ): ReturnType<typeof checkExternalEvent> {
    const result = checkExternalEvent(snapshot, event);
    if (result?.status === 'rejected' || result?.status === 'partial') {
      this.#traceSink.recordDeadLetter({
        targetAddress: this.durable.rootAddress,
        event,
        reason: result.status,
        detail: { error: new Error(JSON.stringify(result)) },
      });
    }
    return result;
  }

  public inspect(observer: (event: InspectionEvent) => void): Subscription {
    return this.durable.inspect(observer);
  }

  public shouldContinue(checkpoint: DurableCheckpoint): boolean {
    return (
      this.adapter.events.isAborted ||
      checkpoint.inbox.length > 0 ||
      this.adapter.events.size > 0 ||
      this.adapter.inFlightLogic.size > 0 ||
      this.adapter.children?.pending === true ||
      hasPendingTimers(this.adapter, this.waitForTimers)
    );
  }

  public async awaitNextEvent(): Promise<EventFromLogic<TLogic> | undefined> {
    if (this.adapter.events.isAborted) {
      return undefined;
    }
    try {
      const event = await this.durable.waitForEvent();
      return event.type === CHILD_SETTLED_EVENT ? undefined : event;
    } catch (error) {
      if (error instanceof DurableExecutionCancelledError) {
        return undefined;
      }
      throw error;
    }
  }

  public async markAborted(snapshot: DurableSnapshot<TLogic>): Promise<void> {
    stopLiveChildren(snapshot);
    await this.#store.markStatus(this.identity, 'stopped');
  }

  public async dispose(): Promise<void> {
    this.adapter.timers.dispose();
    try {
      await this.adapter.children?.dispose();
    } finally {
      try {
        await this.#journal?.flush({ close: true });
      } finally {
        await this.#traceSink.flush();
      }
    }
  }
}
