import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { redactSensitive } from '@zf/config';
import type {
  AnyEventObject,
  DeadLetterDetail,
  EventRejectionReason,
  InspectionEvent,
} from 'xstate';

export type TraceRecordType = InspectionEvent['type'] | '@xstate.deadLetter';

export interface TraceRecord {
  readonly timestamp: string;
  readonly runId: string;
  readonly type: TraceRecordType;
  readonly actorAddress: string;
  readonly eventType?: string;
  readonly payload: unknown;
}

export interface DeadLetterTraceInput {
  readonly sourceAddress?: string;
  readonly targetAddress?: string;
  readonly targetId?: string;
  readonly event: AnyEventObject;
  readonly reason: EventRejectionReason;
  readonly detail?: DeadLetterDetail;
}

export interface JsonlTraceSinkOptions {
  readonly runId: string;
  readonly filePath?: string;
  readonly now?: () => number;
}

const maxSanitizeDepth = 10;

const isNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const readActorAddress = (value: unknown, fallback = 'unknown'): string => {
  if (!isRecord(value)) {
    return fallback;
  }
  if (typeof value['address'] === 'string' && value['address'].length > 0) {
    return value['address'];
  }
  if (typeof value['id'] === 'string' && value['id'].length > 0) {
    return value['id'];
  }
  return fallback;
};

const isActorLike = (value: Record<string, unknown>): boolean =>
  typeof value['send'] === 'function' && typeof value['getSnapshot'] === 'function';

const sanitizePrimitive = (value: unknown): unknown => {
  if (value === null || typeof value === 'string' || typeof value === 'number') {
    return value;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint' || typeof value === 'symbol') {
    return value.toString();
  }
  return typeof value === 'function' ? '[Function]' : undefined;
};

const sanitizeObject = (
  value: Record<string, unknown>,
  seen: WeakSet<object>,
  depth: number,
): unknown => {
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (isActorLike(value)) {
    return { '@actor': readActorAddress(value) };
  }
  seen.add(value);
  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    const cleaned = sanitizeValue(nested, seen, depth + 1);
    if (cleaned !== undefined) {
      output[key] = cleaned;
    }
  }
  seen.delete(value);
  return output;
};

const sanitizeValue = (value: unknown, seen: WeakSet<object>, depth: number): unknown => {
  if (!isRecord(value)) {
    return sanitizePrimitive(value);
  }
  if (depth > maxSanitizeDepth) {
    return '[MaxDepth]';
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  if (Array.isArray(value)) {
    seen.add(value);
    const items = value.map((item) => sanitizeValue(item, seen, depth + 1));
    seen.delete(value);
    return items;
  }
  return sanitizeObject(value, seen, depth);
};

export const sanitizeInspectionEvent = (event: InspectionEvent): unknown =>
  redactSensitive(sanitizeValue(event, new WeakSet<object>(), 0));

export class JsonlTraceSink {
  readonly #runId: string;
  readonly #filePath: string | undefined;
  readonly #now: () => number;
  readonly #memoryRecords: TraceRecord[] = [];
  #writeChain: Promise<void> = Promise.resolve();
  #writeError: unknown = undefined;
  #dirCreated = false;

  public constructor(options: JsonlTraceSinkOptions) {
    this.#runId = options.runId;
    this.#filePath = options.filePath;
    this.#now = options.now ?? Date.now;
  }

  public readonly inspect = (event: InspectionEvent): void => {
    const fallbackId = event.type === '@xstate.actor' ? event.id : 'unknown';
    const record: TraceRecord = {
      timestamp: new Date(this.#now()).toISOString(),
      runId: this.#runId,
      type: event.type,
      actorAddress: readActorAddress(event.actorRef, fallbackId),
      ...(event.type === '@xstate.transition' ? { eventType: event.eventType } : {}),
      payload: sanitizeInspectionEvent(event),
    };
    this.#enqueue(record);
  };

  public readonly recordDeadLetter = (input: DeadLetterTraceInput): void => {
    const record: TraceRecord = {
      timestamp: new Date(this.#now()).toISOString(),
      runId: this.#runId,
      type: '@xstate.deadLetter',
      actorAddress: input.targetAddress ?? input.targetId ?? input.sourceAddress ?? 'unknown',
      eventType: input.event.type,
      payload: redactSensitive(sanitizeValue(input, new WeakSet<object>(), 0)),
    };
    this.#enqueue(record);
  };

  public async flush(): Promise<void> {
    await this.#writeChain;
    if (this.#writeError !== undefined) {
      const error = this.#writeError;
      this.#writeError = undefined;
      throw error;
    }
  }

  public async readAll(): Promise<readonly TraceRecord[]> {
    if (this.#filePath === undefined) {
      return this.#memoryRecords.map((item) => JSON.parse(JSON.stringify(item)) as TraceRecord);
    }
    await this.flush();
    return this.#readDiskLines(this.#filePath);
  }

  #enqueue(record: TraceRecord): void {
    if (this.#filePath === undefined) {
      this.#memoryRecords.push(record);
      return;
    }
    const target = this.#filePath;
    const line = `${JSON.stringify(record)}\n`;
    this.#writeChain = this.#writeChain
      .then(() => this.#appendLine(target, line))
      .catch((error: unknown) => {
        this.#writeError ??= error;
      });
  }

  async #appendLine(filePath: string, line: string): Promise<void> {
    if (!this.#dirCreated) {
      await mkdir(dirname(filePath), { recursive: true });
      this.#dirCreated = true;
    }
    await appendFile(filePath, line, 'utf8');
  }

  async #readDiskLines(filePath: string): Promise<readonly TraceRecord[]> {
    try {
      const content = await readFile(filePath, 'utf8');
      return content
        .split('\n')
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as TraceRecord);
    } catch (error) {
      if (isNotFoundError(error)) {
        return [];
      }
      throw error;
    }
  }
}
