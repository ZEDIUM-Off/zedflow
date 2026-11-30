import type { CredentialBarrier } from '@zf/ai';
import { redactSensitive } from '@zf/config';
import type {
  ActorInspectionEvent,
  InspectionEvent,
  Snapshot,
  TransitionInspectionEvent,
} from 'xstate';

export type TraceRecordKind = 'actor' | 'transition';

export interface TraceRecord {
  readonly runId: string;
  readonly machineId: string;
  readonly sequence: number;
  readonly timestamp: string;
  readonly type: InspectionEvent['type'];
  readonly kind: TraceRecordKind;
  readonly eventType: string;
  readonly actorAddress: string;
  readonly actorId: string;
  readonly rootId: string;
  readonly stateValue?: unknown;
  readonly sanitizedPayload: unknown;
}

export interface ActivityCorrelatorOptions {
  readonly runId: string;
  readonly machineId: string;
  readonly credentials?: CredentialBarrier;
  readonly now?: () => Date;
  readonly onRecord?: (record: TraceRecord) => void;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const normalizeObjectEntries = (value: object, seen: WeakSet<object>): Record<string, unknown> => {
  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    if (nested !== undefined && typeof nested !== 'function') {
      output[key] = normalizeForJson(nested, seen);
    }
  }
  return output;
};

const normalizeForJson = (value: unknown, seen: WeakSet<object>): unknown => {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' || typeof value === 'symbol' ? `[${typeof value}]` : value;
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);
  return Array.isArray(value)
    ? value.map((item) => normalizeForJson(item, seen))
    : normalizeObjectEntries(value, seen);
};

const summarizeSnapshot = (snapshot: Snapshot<unknown>): Record<string, unknown> => {
  const summary: Record<string, unknown> = { status: snapshot.status };
  if (isRecord(snapshot) && 'value' in snapshot && snapshot['value'] !== undefined) {
    summary['value'] = normalizeForJson(snapshot['value'], new WeakSet<object>());
  }
  if (snapshot.output !== undefined) {
    summary['output'] = normalizeForJson(snapshot.output, new WeakSet<object>());
  }
  if (snapshot.error !== undefined) {
    summary['error'] = normalizeForJson(snapshot.error, new WeakSet<object>());
  }
  return summary;
};

const extractActorPayload = (event: ActorInspectionEvent): Record<string, unknown> => ({
  id: event.id,
  sessionId: event.actorRef.sessionId,
  parentSessionId: event.parentRef?.sessionId,
  src: typeof event.src === 'string' ? event.src : '[logic]',
  snapshot: summarizeSnapshot(event.snapshot),
});

const extractTransitionPayload = (event: TransitionInspectionEvent): Record<string, unknown> => ({
  eventType: event.eventType,
  event: normalizeForJson(event.event, new WeakSet<object>()),
  sourceSessionId: event.sourceRef?.sessionId,
  targetSessionId: event.targetRef?.sessionId,
  snapshot: summarizeSnapshot(event.snapshot),
  actions: event.actions.map((action) => ({
    type: action.type,
    params: normalizeForJson(action.params, new WeakSet<object>()),
  })),
  sent: event.sent.map((entry) => ({
    targetId: entry.targetId,
    eventType: entry.event.type,
    ...(entry.delay !== undefined ? { delay: entry.delay } : {}),
    ...(entry.id !== undefined ? { id: entry.id } : {}),
  })),
});

const extractActorMeta = (
  event: InspectionEvent,
): { readonly actorAddress: string; readonly actorId: string; readonly stateValue: unknown } => {
  const actorId =
    event.type === '@xstate.actor' ? event.id : (event.actorRef.sessionId ?? 'unknown');
  const ref = event.actorRef as unknown;
  const rawAddr = isRecord(ref) && typeof ref['address'] === 'string' ? ref['address'] : '';
  const stateValue =
    isRecord(event.snapshot) && 'value' in event.snapshot
      ? normalizeForJson(event.snapshot['value'], new WeakSet<object>())
      : undefined;
  return { actorAddress: rawAddr.length > 0 ? rawAddr : actorId, actorId, stateValue };
};

const sanitizeTracePayload = (
  payload: unknown,
  credentials: CredentialBarrier | undefined,
): unknown => {
  const redacted = redactSensitive(payload);
  return credentials !== undefined ? credentials.sanitizeForTrace(redacted) : redacted;
};

export class ActivityCorrelator {
  readonly #runId: string;
  readonly #machineId: string;
  readonly #credentials: CredentialBarrier | undefined;
  readonly #now: () => Date;
  readonly #onRecord: ((record: TraceRecord) => void) | undefined;
  readonly #records: TraceRecord[] = [];
  #sequence = 0;

  public constructor(options: ActivityCorrelatorOptions) {
    this.#runId = options.runId;
    this.#machineId = options.machineId;
    this.#credentials = options.credentials;
    this.#now = options.now ?? (() => new Date());
    this.#onRecord = options.onRecord;
  }

  public inspect(event: InspectionEvent): TraceRecord {
    const isActor = event.type === '@xstate.actor';
    const rawPayload = isActor ? extractActorPayload(event) : extractTransitionPayload(event);
    const sanitizedPayload = sanitizeTracePayload(rawPayload, this.#credentials);
    const meta = extractActorMeta(event);
    this.#sequence += 1;
    const record: TraceRecord = {
      runId: this.#runId,
      machineId: this.#machineId,
      sequence: this.#sequence,
      timestamp: this.#now().toISOString(),
      type: event.type,
      kind: isActor ? 'actor' : 'transition',
      eventType: isActor ? event.type : event.eventType,
      actorAddress: meta.actorAddress,
      actorId: meta.actorId,
      rootId: event.rootId,
      ...(meta.stateValue !== undefined ? { stateValue: meta.stateValue } : {}),
      sanitizedPayload,
    };
    this.#records.push(record);
    this.#onRecord?.(record);
    return record;
  }

  public records(): readonly TraceRecord[] {
    return [...this.#records];
  }

  public toJsonl(): string {
    return this.#records.map((record) => JSON.stringify(record)).join('\n');
  }

  public asInspector(): (event: InspectionEvent) => void {
    return (event: InspectionEvent): void => {
      this.inspect(event);
    };
  }
}
