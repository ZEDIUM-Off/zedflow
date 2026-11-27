import type { AnyActorLogic, InspectionEvent } from 'xstate';
import { createDurable } from 'xstate/durable';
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

const buildAdapter = <TLogic extends AnyActorLogic>(
  config: OpenRunContextConfig<TLogic>,
  journal: DurableEffectJournal,
  indexRef: { readonly read: () => number },
): HostDurableAdapter<TLogic> =>
  new HostDurableAdapter<TLogic>({
    runId: config.runId,
    now: config.now,
    liveTimers: config.liveTimers,
    journal,
    getTransitionIndex: () => indexRef.read(),
    ...(config.resolveEffectPolicy !== undefined
      ? { resolveEffectPolicy: config.resolveEffectPolicy }
      : {}),
    ...(config.signal !== undefined ? { signal: config.signal } : {}),
  });

export const openRunContext = <TLogic extends AnyActorLogic>(
  config: OpenRunContextConfig<TLogic>,
): DurableRunContext<TLogic> => {
  const journal = new DurableEffectJournal({
    runId: config.runId,
    backend: config.backend,
    now: config.now,
    ...(config.restartLimit !== undefined ? { restartLimit: config.restartLimit } : {}),
  });
  const indexRef: { read: () => number } = { read: () => 0 };
  const adapter = buildAdapter(config, journal, indexRef);
  const durable = createDurable(config.logic, adapter, {
    inspect: (event) => {
      config.traceSink.inspect(event);
      config.inspect?.(event);
    },
  });
  indexRef.read = () => durable.nextTransitionIndex;
  return new DurableRunContext({
    identity: toRunIdentity(config.runId, durable, config.parentRunId),
    durable,
    adapter,
    traceSink: config.traceSink,
    store: config.store,
    journal,
    waitForTimers: config.waitForTimers,
  });
};
