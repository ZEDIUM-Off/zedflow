import type { AnyActorLogic, AnyEventObject, EventFromLogic, TransitionCheck } from 'xstate';
import type { DurableCheckpoint, DurableSnapshot } from 'xstate/durable';
import type { RunStatus } from '../trace/run-index.ts';

/** A consistent, checkpointed view. No snapshot exists until initialization finishes. */
export interface LiveRunSnapshot<TLogic extends AnyActorLogic> {
  readonly revision: number;
  readonly phase: RunStatus | 'opening' | 'failed';
  readonly snapshot?: DurableSnapshot<TLogic>;
  readonly checkpoint?: DurableCheckpoint;
}

export interface LiveEventResult {
  readonly status: 'applied' | 'rejected' | 'duplicate' | 'full' | 'ended' | 'cancelled' | 'failed';
  /** True only after this execution applied and checkpointed the event; false means unconfirmed. */
  readonly persisted: boolean;
  readonly checkResult?: TransitionCheck<AnyEventObject>;
}

/** Acceptance is only an in-memory queue acknowledgement, never a persistence claim. */
export interface LiveEventReceipt {
  readonly requestId: string;
  readonly accepted: boolean;
  readonly persisted: false;
  readonly completion: Promise<LiveEventResult>;
}

export interface LiveSendOptions {
  /** Stable identity shared with durable send deduplication for this run. */
  readonly requestId: string;
}

/** An attachment to one owning execution, not a lease or a persistent actor. */
export interface LiveRunConnection<TLogic extends AnyActorLogic> {
  readonly getSnapshot: () => LiveRunSnapshot<TLogic>;
  /** Immediately delivers the current view, then each checkpoint and the final phase. */
  readonly subscribe: (listener: (view: LiveRunSnapshot<TLogic>) => void) => () => void;
  /** Bounded FIFO admission. Recent identities reuse receipts; durable duplicates do not imply persistence. */
  readonly send: (event: EventFromLogic<TLogic>, options: LiveSendOptions) => LiveEventReceipt;
  /** Cancels the owner cooperatively, including other connections; terminal snapshots win. */
  readonly cancel: () => void;
  /** Removes this connection's listeners; already accepted events are not withdrawn. */
  readonly disconnect: () => void;
}

export type LiveRunSource<TLogic extends AnyActorLogic> = Omit<
  LiveRunConnection<TLogic>,
  'disconnect'
>;
