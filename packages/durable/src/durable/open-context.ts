import {
  type AnyActorLogic,
  type AnyEventObject,
  type InspectionEvent,
  deliverEvent,
} from 'xstate';
import { type DurableExecution, type DurableSnapshot, createDurable } from 'xstate/durable';
import type { CheckpointBackend } from '../backends/contract.ts';
import { RunLayout } from '../backends/layout.ts';
import { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import { RunIndex } from '../trace/run-index.ts';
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
  readonly signal?: AbortSignal;
  readonly restartLimit?: number;
  readonly persistWithinMs?: number;
  readonly resolveEffectPolicy?: EffectPolicyResolver;
  readonly inspect?: (event: InspectionEvent) => void;
}

export const resolveBackendLayout = (
  backend: CheckpointBackend,
  explicit?: RunLayout,
): RunLayout | undefined => {
  if (explicit !== undefined) {
    return explicit;
  }
  return backend.kind === 'fs' && 'layout' in backend && backend.layout instanceof RunLayout
    ? backend.layout
    : undefined;
};

export const createDefaultIndex = (
  backend: CheckpointBackend,
  explicit?: RunIndex,
  layout?: RunLayout,
): RunIndex => {
  if (explicit !== undefined) {
    return explicit;
  }
  return backend.kind === 'fs' && layout !== undefined
    ? new RunIndex({ filePath: layout.indexFile() })
    : new RunIndex();
};

export const resolveTraceSink = (
  runId: string,
  backend: CheckpointBackend,
  now: () => number,
  layout?: RunLayout,
): JsonlTraceSink =>
  new JsonlTraceSink({
    runId,
    now,
    ...(backend.kind === 'fs' && layout !== undefined ? { filePath: layout.traceFile(runId) } : {}),
  });

export const admitRequest = async (
  backend: CheckpointBackend,
  scopeKey: string,
  meta: { readonly requestId: string; readonly runId: string; readonly kind: 'start' | 'send' },
  now: () => number,
): Promise<void> => {
  await backend.saveRequest?.(scopeKey, { ...meta, admittedAt: new Date(now()).toISOString() });
};

export type { EffectPolicyResolver } from './effect-journal.ts';

interface RuntimeRefs<TLogic extends AnyActorLogic> {
  durable: DurableExecution<TLogic> | undefined;
  latestSnapshot: DurableSnapshot<TLogic> | undefined;
}

const buildAdapter = <TLogic extends AnyActorLogic>(
  config: OpenRunContextConfig<TLogic>,
  journal: DurableEffectJournal,
  refs: RuntimeRefs<TLogic>,
): HostDurableAdapter<TLogic> =>
  new HostDurableAdapter<TLogic>({
    runId: config.runId,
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

export const openRunContext = <TLogic extends AnyActorLogic>(
  config: OpenRunContextConfig<TLogic>,
): DurableRunContext<TLogic> => {
  const journal = buildJournal(config);
  const refs: RuntimeRefs<TLogic> = { durable: undefined, latestSnapshot: undefined };
  const adapter = buildAdapter(config, journal, refs);
  const durable = createDurable(config.logic, adapter, {
    inspect: (event) => {
      config.traceSink.inspect(event);
      config.inspect?.(event);
    },
  });
  refs.durable = durable;
  return new DurableRunContext({
    identity: toRunIdentity(config.runId, durable, config.parentRunId),
    durable,
    adapter,
    traceSink: config.traceSink,
    store: config.store,
    journal,
    waitForTimers: config.waitForTimers,
    onSnapshot: (snapshot) => {
      refs.latestSnapshot = snapshot;
    },
  });
};
