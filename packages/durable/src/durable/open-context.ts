import {
  type AnyActorLogic,
  type AnyEventObject,
  type InspectionEvent,
  deliverEvent,
} from 'xstate';
import { type DurableExecution, type DurableSnapshot, createDurable } from 'xstate/durable';
import type { CheckpointBackend } from '../backends/contract.ts';
import type { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import { ChildMachineHost } from './child-host.ts';
import type { ChildRunExecutor } from './child-session.ts';
import { HostDurableAdapter } from './adapter.ts';
import { DurableEffectJournal, type EffectPolicyResolver } from './effect-journal.ts';
import { DurableRunContext } from './run-context.ts';
import { type DurableRunStore, toRunIdentity } from './run-store.ts';

export interface OpenRunContextConfig<TLogic extends AnyActorLogic> {
  readonly runId: string;
  readonly logic: TLogic;
  readonly backend: CheckpointBackend;
  readonly store: DurableRunStore;
  readonly traceSink: JsonlTraceSink;
  readonly now: () => number;
  readonly liveTimers: boolean;
  readonly waitForTimers: boolean;
  readonly parentRunId?: string;
  readonly childActorId?: string;
  readonly executeChild?: ChildRunExecutor;
  readonly signal?: AbortSignal;
  readonly restartLimit?: number;
  readonly persistWithinMs?: number;
  readonly liveEventCapacity?: number;
  readonly resolveEffectPolicy?: EffectPolicyResolver;
  readonly inspect?: (event: InspectionEvent) => void;
  readonly inspectRun?: (runId: string, event: InspectionEvent) => void;
}

export type { EffectPolicyResolver } from './effect-journal.ts';

interface RuntimeRefs<TLogic extends AnyActorLogic> {
  adapter?: HostDurableAdapter<TLogic>;
  durable: DurableExecution<TLogic> | undefined;
  latestSnapshot: DurableSnapshot<TLogic> | undefined;
}

const buildChildHost = <TLogic extends AnyActorLogic>(
  config: OpenRunContextConfig<TLogic>,
  refs: RuntimeRefs<TLogic>,
): ChildMachineHost | undefined =>
  config.executeChild === undefined
    ? undefined
    : new ChildMachineHost({
        runId: config.runId,
        waitForTimers: config.waitForTimers,
        logic: config.logic,
        execute: config.executeChild,
        notify: (event) => refs.adapter?.events.push(event),
      });

const buildAdapter = <TLogic extends AnyActorLogic>(
  config: OpenRunContextConfig<TLogic>,
  journal: DurableEffectJournal,
  refs: RuntimeRefs<TLogic>,
): HostDurableAdapter<TLogic> =>
  new HostDurableAdapter<TLogic>({
    runId: config.runId,
    children: buildChildHost(config, refs),
    now: config.now,
    liveTimers: config.liveTimers,
    journal,
    getRootAddress: () => refs.durable?.rootAddress,
    deliverChildTimer: (sourceAddress: string, event: AnyEventObject) => {
      if (refs.durable === undefined || refs.latestSnapshot === undefined) {
        return;
      }
      const child = refs.durable.getActorRef(refs.latestSnapshot, sourceAddress);
      if (child !== undefined) {
        deliverEvent(child, child, event);
      }
    },
    onDeadLetter: config.traceSink.recordDeadLetter,
    ...(config.resolveEffectPolicy !== undefined
      ? { resolveEffectPolicy: config.resolveEffectPolicy }
      : {}),
    ...(config.signal !== undefined ? { signal: config.signal } : {}),
  });

const buildJournal = <TLogic extends AnyActorLogic>(
  config: OpenRunContextConfig<TLogic>,
): DurableEffectJournal =>
  new DurableEffectJournal({
    runId: config.runId,
    backend: config.backend,
    now: config.now,
    ...(config.restartLimit !== undefined ? { restartLimit: config.restartLimit } : {}),
    ...(config.persistWithinMs !== undefined ? { persistWithinMs: config.persistWithinMs } : {}),
  });

const inspectContext =
  <TLogic extends AnyActorLogic>(config: OpenRunContextConfig<TLogic>) =>
  (event: InspectionEvent): void => {
    config.traceSink.inspect(event);
    config.inspect?.(event);
    config.inspectRun?.(config.runId, event);
  };

export const openRunContext = <TLogic extends AnyActorLogic>(
  config: OpenRunContextConfig<TLogic>,
): DurableRunContext<TLogic> => {
  const journal = buildJournal(config);
  const refs: RuntimeRefs<TLogic> = { durable: undefined, latestSnapshot: undefined };
  const adapter = buildAdapter(config, journal, refs);
  refs.adapter = adapter;
  const durable = createDurable(config.logic, adapter, {
    inspect: inspectContext(config),
  });
  refs.durable = durable;
  return new DurableRunContext({
    identity: toRunIdentity(config.runId, durable, config.parentRunId, config.childActorId),
    durable,
    adapter,
    traceSink: config.traceSink,
    store: config.store,
    journal,
    waitForTimers: config.waitForTimers,
    ...(config.liveEventCapacity !== undefined
      ? { liveEventCapacity: config.liveEventCapacity }
      : {}),
    onSnapshot: (snapshot) => {
      refs.latestSnapshot = snapshot;
    },
  });
};
