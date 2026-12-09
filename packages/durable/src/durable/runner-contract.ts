import type {
  AnyActorLogic,
  AnyEventObject,
  InputFrom,
  InspectionEvent,
  TransitionCheck,
} from 'xstate';
import type { DurableCheckpoint, DurableSnapshot } from 'xstate/durable';
import type { CheckpointBackend } from '../backends/contract.ts';
import type { RunLayout } from '../backends/layout.ts';
import type { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import type { RunIndex, RunStatus } from '../trace/run-index.ts';
import type { EffectPolicyResolver } from './effect-journal.ts';

export interface DurableRunnerOptions {
  readonly backend: CheckpointBackend;
  readonly index?: RunIndex;
  readonly layout?: RunLayout;
  readonly now?: () => number;
  readonly liveTimers?: boolean;
  readonly inspect?: (event: InspectionEvent) => void;
  readonly restartLimit?: number;
  readonly persistWithinMs?: number;
  readonly resolveEffectPolicy?: EffectPolicyResolver;
}

export interface RunExecutionOptions {
  readonly waitForTimers?: boolean;
  readonly signal?: AbortSignal;
  readonly traceSink?: JsonlTraceSink;
  readonly requestId?: string;
}

export interface StartRunOptions<TLogic extends AnyActorLogic> extends RunExecutionOptions {
  readonly logic: TLogic;
  readonly runId?: string;
  readonly input?: InputFrom<TLogic>;
  readonly parentRunId?: string;
  readonly childActorId?: string;
}

export interface DurableRunResult<TLogic extends AnyActorLogic> {
  readonly runId: string;
  readonly snapshot: DurableSnapshot<TLogic>;
  readonly checkpoint: DurableCheckpoint;
  readonly status: RunStatus;
  readonly checkResult?: TransitionCheck<AnyEventObject>;
}
