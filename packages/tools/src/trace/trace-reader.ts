import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

export interface TraceEntry {
  readonly lineNumber: number;
  readonly data: Readonly<Record<string, unknown>>;
  readonly type?: string;
  readonly actorAddress?: string;
  readonly actorId?: string;
}

export interface MalformedTraceLine {
  readonly lineNumber: number;
  readonly raw: string;
  readonly error: string;
}

export interface TraceFilter {
  readonly type?: string;
  readonly actorAddress?: string;
  readonly actorId?: string;
}

export interface TracePageQuery extends TraceFilter {
  readonly offset?: number;
  readonly limit?: number;
}

export interface TracePage {
  readonly entries: readonly TraceEntry[];
  readonly malformed: readonly MalformedTraceLine[];
  readonly offset: number;
  readonly limit: number;
  readonly totalMatched: number;
  readonly hasMore: boolean;
}

export interface TraceCount {
  readonly total: number;
  readonly matched: number;
  readonly malformed: number;
  readonly byType: Readonly<Record<string, number>>;
}

type ParsedTraceLine =
  | { readonly ok: true; readonly entry: TraceEntry }
  | { readonly ok: false; readonly malformed: MalformedTraceLine };

const DEFAULT_TRACE_LIMIT = 50;
const MAX_TRACE_LIMIT = 500;
const MAX_MALFORMED_LINES = 50;
const MAX_RAW_LENGTH = 200;

const isNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const clampLimit = (limit?: number): number =>
  Math.min(MAX_TRACE_LIMIT, Math.max(1, Math.trunc(limit ?? DEFAULT_TRACE_LIMIT)));

const matchesFilter = (entry: TraceEntry, filter: TraceFilter): boolean => {
  if (filter.type !== undefined && entry.type !== filter.type) {
    return false;
  }
  const actor = entry.actorAddress ?? entry.actorId;
  if (filter.actorAddress !== undefined && actor !== filter.actorAddress) {
    return false;
  }
  return filter.actorId === undefined || actor === filter.actorId;
};

const readOptString = (data: Record<string, unknown>, key: string): string | undefined =>
  typeof data[key] === 'string' ? data[key] : undefined;

const buildTraceEntry = (lineNumber: number, data: Record<string, unknown>): TraceEntry => {
  const type = readOptString(data, 'type');
  const actorAddress = readOptString(data, 'actorAddress') ?? readOptString(data, 'actorId');
  const actorId = readOptString(data, 'actorId') ?? actorAddress;
  return {
    lineNumber,
    data,
    ...(type !== undefined ? { type } : {}),
    ...(actorAddress !== undefined ? { actorAddress } : {}),
    ...(actorId !== undefined ? { actorId } : {}),
  };
};

const parseTraceLine = (line: string, lineNumber: number): ParsedTraceLine => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid JSON';
    return {
      ok: false,
      malformed: { lineNumber, raw: line.slice(0, MAX_RAW_LENGTH), error: message },
    };
  }
  if (!isPlainObject(parsed)) {
    const error = 'Trace entry must be a JSON object';
    return { ok: false, malformed: { lineNumber, raw: line.slice(0, MAX_RAW_LENGTH), error } };
  }
  return { ok: true, entry: buildTraceEntry(lineNumber, parsed) };
};

export class TraceReader {
  readonly #filePath: string;

  public constructor(filePath: string) {
    this.#filePath = filePath;
  }

  public get filePath(): string {
    return this.#filePath;
  }

  public async readPage(query: TracePageQuery = {}): Promise<TracePage> {
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const limit = clampLimit(query.limit);
    const entries: TraceEntry[] = [];
    const malformed: MalformedTraceLine[] = [];
    let totalMatched = 0;
    await this.#forEachLine((line, lineNumber) => {
      const parsed = parseTraceLine(line, lineNumber);
      if (!parsed.ok) {
        if (malformed.length < MAX_MALFORMED_LINES) {
          malformed.push(parsed.malformed);
        }
        return;
      }
      if (!matchesFilter(parsed.entry, query)) {
        return;
      }
      if (totalMatched >= offset && entries.length < limit) {
        entries.push(parsed.entry);
      }
      totalMatched += 1;
    });
    const hasMore = offset + entries.length < totalMatched;
    return { entries, malformed, offset, limit, totalMatched, hasMore };
  }

  public async count(filter: TraceFilter = {}): Promise<TraceCount> {
    const byType: Record<string, number> = {};
    let total = 0;
    let matched = 0;
    let malformed = 0;
    await this.#forEachLine((line, lineNumber) => {
      const parsed = parseTraceLine(line, lineNumber);
      if (!parsed.ok) {
        malformed += 1;
        return;
      }
      total += 1;
      if (!matchesFilter(parsed.entry, filter)) {
        return;
      }
      matched += 1;
      const key = parsed.entry.type ?? 'unknown';
      byType[key] = (byType[key] ?? 0) + 1;
    });
    return { total, matched, malformed, byType };
  }

  public async tail(limit = DEFAULT_TRACE_LIMIT, filter: TraceFilter = {}): Promise<TracePage> {
    const bounded = clampLimit(limit);
    const entries: TraceEntry[] = [];
    const malformed: MalformedTraceLine[] = [];
    let totalMatched = 0;
    await this.#forEachLine((line, lineNumber) => {
      const parsed = parseTraceLine(line, lineNumber);
      if (!parsed.ok) {
        if (malformed.length < MAX_MALFORMED_LINES) {
          malformed.push(parsed.malformed);
        }
        return;
      }
      if (!matchesFilter(parsed.entry, filter)) {
        return;
      }
      totalMatched += 1;
      if (entries.length >= bounded) {
        entries.shift();
      }
      entries.push(parsed.entry);
    });
    const offset = Math.max(0, totalMatched - entries.length);
    return { entries, malformed, offset, limit: bounded, totalMatched, hasMore: false };
  }

  async #forEachLine(onLine: (line: string, lineNumber: number) => void): Promise<void> {
    const stream = createReadStream(this.#filePath, { encoding: 'utf8' });
    const rl = createInterface({ input: stream, crlfDelay: Infinity });
    let lineNumber = 0;
    try {
      for await (const rawLine of rl) {
        lineNumber += 1;
        if (rawLine.trim().length > 0) {
          onLine(rawLine, lineNumber);
        }
      }
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }
    } finally {
      rl.close();
      stream.destroy();
    }
  }
}
