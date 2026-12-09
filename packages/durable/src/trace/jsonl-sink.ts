import { readFile } from 'node:fs/promises';
import { isNotFoundError } from './run-meta.ts';
import { TraceBatchWriter, type TraceAppend } from './trace-batch-writer.ts';
import {
  TracePayloadSanitizer,
  type TracePayloadLimits,
  readActorAddress,
} from './trace-payload.ts';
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

export interface JsonlTraceSinkOptions extends TracePayloadLimits {
  readonly append?: TraceAppend;
  readonly runId: string;
  readonly filePath?: string;
  readonly now?: () => number;
}

export const sanitizeInspectionEvent = (event: InspectionEvent): unknown =>
  new TracePayloadSanitizer().sanitize(event);

export class JsonlTraceSink {
  readonly #runId: string;
  readonly #filePath: string | undefined;
  readonly #now: () => number;
  readonly #memoryRecords: TraceRecord[] = [];
  readonly #writer: TraceBatchWriter | undefined;
  readonly #sanitizer: TracePayloadSanitizer;

  public constructor(options: JsonlTraceSinkOptions) {
    this.#runId = options.runId;
    this.#filePath = options.filePath;
    this.#now = options.now ?? Date.now;
    this.#sanitizer = new TracePayloadSanitizer(options);
    this.#writer =
      options.filePath === undefined
        ? undefined
        : new TraceBatchWriter(options.filePath, options.append);
  }

  public readonly inspect = (event: InspectionEvent): void => {
    const fallbackId = event.type === '@xstate.actor' ? event.id : 'unknown';
    const record: TraceRecord = {
      timestamp: new Date(this.#now()).toISOString(),
      runId: this.#runId,
      type: event.type,
      actorAddress: readActorAddress(event.actorRef, fallbackId),
      ...(event.type === '@xstate.transition' ? { eventType: event.eventType } : {}),
      payload: this.#sanitizer.sanitize(event),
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
      payload: this.#sanitizer.sanitize(input),
    };
    this.#enqueue(record);
  };

  public async flush(): Promise<void> {
    await this.#writer?.flush();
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
    this.#writer?.enqueue(`${JSON.stringify(record)}\n`);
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
