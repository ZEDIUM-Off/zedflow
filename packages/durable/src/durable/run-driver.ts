import type { AnyActorLogic } from 'xstate';
import type { DurableSnapshot } from 'xstate/durable';
import type { DurableRunContext, RunStepState } from './run-context.ts';
import { type DurableRunStore, readSnapshotStatus } from './run-store.ts';
import type { DurableRunResult } from './runner-contract.ts';
import { LiveEventWriter } from './live-event-writer.ts';

export const assertActiveRun = (
  runId: string,
  snapshot: Parameters<typeof readSnapshotStatus>[0],
): void => {
  const status = readSnapshotStatus(snapshot);
  if (status !== 'active') {
    throw new Error(`Cannot send event to non-active run "${runId}" (${status})`);
  }
};

export class RunDriver {
  readonly #store: DurableRunStore;
  readonly #now: () => number;
  readonly #external: LiveEventWriter;

  public constructor(store: DurableRunStore, now: () => number) {
    this.#store = store;
    this.#now = now;
    this.#external = new LiveEventWriter(store, now);
  }

  public async drive<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    initial: RunStepState<TLogic>,
    onSnapshot?: (snapshot: DurableSnapshot<TLogic>) => void,
    onPark?: () => void,
  ): Promise<DurableRunResult<TLogic>> {
    let current = initial;
    this.#publish(context, current, onSnapshot);
    while (readSnapshotStatus(current.snapshot) === 'active') {
      context.adapter.timers.advanceTo(this.#now());
      if (!context.shouldContinue(current.checkpoint)) {
        break;
      }
      const next = await this.#next(context, current, onSnapshot);
      if (next === undefined) {
        break;
      }
      current = next;
    }
    onPark?.();
    return this.#finish(context, current);
  }

  async #next<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    current: RunStepState<TLogic>,
    onSnapshot?: (snapshot: DurableSnapshot<TLogic>) => void,
  ): Promise<RunStepState<TLogic> | undefined> {
    const event = await context.awaitNextEvent();
    if (context.adapter.events.isAborted) {
      return undefined;
    }
    if (event === undefined) {
      return current;
    }
    const request = context.live.events.take(event);
    const next =
      request === undefined
        ? await context.applyEvent(current.snapshot, event)
        : await this.#external.apply(context, current, request);
    if (request === undefined) {
      context.live.publish(next.snapshot, next.checkpoint);
    }
    onSnapshot?.(next.snapshot);
    return next;
  }

  #publish<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    current: RunStepState<TLogic>,
    onSnapshot?: (snapshot: DurableSnapshot<TLogic>) => void,
  ): void {
    context.live.publish(current.snapshot, current.checkpoint);
    onSnapshot?.(current.snapshot);
  }

  async #finish<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    current: RunStepState<TLogic>,
  ): Promise<DurableRunResult<TLogic>> {
    if (context.adapter.events.isAborted) {
      await context.markAborted(current.snapshot);
      return { runId: context.identity.runId, ...current, status: 'stopped' };
    }
    const nativeStatus = readSnapshotStatus(current.snapshot);
    const status = nativeStatus === 'active' ? 'waiting' : nativeStatus;
    await this.#store.markStatus(context.identity, status);
    return { runId: context.identity.runId, ...current, status };
  }
}
