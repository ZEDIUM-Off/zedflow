import type { AnyActorLogic, AnyEventObject, EventFromLogic, TransitionCheck } from 'xstate';
import type { LiveEventRequest } from './live-event-queue.ts';
import type { DurableRunContext, RunStepState } from './run-context.ts';
import { admitRequest } from './run-resources.ts';
import type { DurableRunStore } from './run-store.ts';

export class LiveEventWriter {
  readonly #store: DurableRunStore;
  readonly #now: () => number;

  public constructor(store: DurableRunStore, now: () => number) {
    this.#store = store;
    this.#now = now;
  }

  public async apply<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    current: RunStepState<TLogic>,
    request: LiveEventRequest,
  ): Promise<RunStepState<TLogic>> {
    const checkResult = context.checkEvent(
      current.snapshot,
      request.event as EventFromLogic<TLogic>,
    );
    if (checkResult?.status === 'rejected') {
      context.live.events.settle(request, { status: 'rejected', persisted: false, checkResult });
      return current;
    }
    if (context.adapter.events.isAborted) {
      return current;
    }
    if (!(await this.#admit(context.identity.runId, request.receipt.requestId))) {
      context.live.events.settle(request, { status: 'duplicate', persisted: false });
      return current;
    }
    // Admission is durable: cancellation must not strand an admitted request without its commit.
    return this.#commit(context, current, request, checkResult);
  }

  async #commit<TLogic extends AnyActorLogic>(
    context: DurableRunContext<TLogic>,
    current: RunStepState<TLogic>,
    request: LiveEventRequest,
    checkResult: TransitionCheck<AnyEventObject> | undefined,
  ): Promise<RunStepState<TLogic>> {
    const next = await context.applyEvent(
      current.snapshot,
      request.event as EventFromLogic<TLogic>,
    );
    context.live.events.settle(request, {
      status: 'applied',
      persisted: true,
      ...(checkResult !== undefined ? { checkResult } : {}),
    });
    context.live.publish(next.snapshot, next.checkpoint);
    return next;
  }

  async #admit(runId: string, requestId: string): Promise<boolean> {
    return (
      await admitRequest(
        this.#store.backend,
        `send:${runId}:${requestId}`,
        { runId, requestId, kind: 'send' },
        this.#now,
      )
    ).admitted;
  }
}
