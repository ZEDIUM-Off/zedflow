import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { AtomicConfigWriter, JsonConfigLoader } from '@zf/config';
import { type LockOptions, lock } from 'proper-lockfile';
import { assertValidRunId, isValidRunId } from '../backends/layout.ts';

export type RunStatus = 'running' | 'waiting' | 'done' | 'error' | 'stopped';

export interface RunIndexEntry {
  readonly runId: string;
  readonly machineId: string;
  readonly machineVersion?: string;
  readonly parentRunId?: string;
  readonly status: RunStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly checkpointCount: number;
}

export interface RunIndexFilter {
  readonly machineId?: string;
  readonly parentRunId?: string;
  readonly status?: RunStatus;
}

export interface RunIndexOptions {
  readonly filePath?: string;
  readonly writer?: AtomicConfigWriter;
  readonly loader?: JsonConfigLoader;
}

interface PersistedRunIndex {
  readonly version: 1;
  readonly entries: Record<string, RunIndexEntry>;
}

const validStatuses = new Set<string>(['running', 'waiting', 'done', 'error', 'stopped']);

const lockRetryOptions: LockOptions = {
  realpath: false,
  retries: { retries: 10, minTimeout: 10, maxTimeout: 100 },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isOptionalString = (value: unknown): boolean =>
  value === undefined || typeof value === 'string';

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const hasValidCore = (value: Record<string, unknown>): boolean =>
  typeof value['runId'] === 'string' &&
  isValidRunId(value['runId']) &&
  typeof value['machineId'] === 'string' &&
  typeof value['status'] === 'string' &&
  validStatuses.has(value['status']);

const hasValidMeta = (value: Record<string, unknown>): boolean =>
  isOptionalString(value['machineVersion']) &&
  isOptionalString(value['parentRunId']) &&
  typeof value['createdAt'] === 'string' &&
  typeof value['updatedAt'] === 'string' &&
  isNonNegativeInt(value['checkpointCount']);

const isRunIndexEntry = (value: unknown): value is RunIndexEntry =>
  isRecord(value) && hasValidCore(value) && hasValidMeta(value);

const parsePersistedIndex = (value: unknown, filePath: string): Map<string, RunIndexEntry> => {
  if (!isRecord(value) || value['version'] !== 1 || !isRecord(value['entries'])) {
    throw new Error(`Invalid run index format in "${filePath}"`);
  }
  const map = new Map<string, RunIndexEntry>();
  for (const [key, entry] of Object.entries(value['entries'])) {
    if (!isRunIndexEntry(entry) || entry.runId !== key) {
      throw new Error(`Invalid run index entry "${key}" in "${filePath}"`);
    }
    map.set(key, entry);
  }
  return map;
};

const matchesFilter = (entry: RunIndexEntry, filter: RunIndexFilter): boolean => {
  if (filter.machineId !== undefined && entry.machineId !== filter.machineId) {
    return false;
  }
  if (filter.parentRunId !== undefined && entry.parentRunId !== filter.parentRunId) {
    return false;
  }
  return filter.status === undefined || entry.status === filter.status;
};

export class RunIndex {
  readonly #filePath: string | undefined;
  readonly #writer: AtomicConfigWriter;
  readonly #loader: JsonConfigLoader;
  readonly #memory = new Map<string, RunIndexEntry>();

  public constructor(options: RunIndexOptions = {}) {
    this.#filePath = options.filePath;
    this.#writer = options.writer ?? new AtomicConfigWriter();
    this.#loader = options.loader ?? new JsonConfigLoader();
  }

  public async upsert(entry: RunIndexEntry): Promise<RunIndexEntry> {
    assertValidRunId(entry.runId);
    if (entry.parentRunId !== undefined) {
      assertValidRunId(entry.parentRunId);
    }
    const stored: RunIndexEntry = { ...entry };
    const filePath = this.#filePath;
    if (filePath === undefined) {
      this.#memory.set(stored.runId, stored);
      return stored;
    }
    await this.#withIndexLock(filePath, async (entries) => {
      entries.set(stored.runId, stored);
      await this.#writeEntries(filePath, entries);
    });
    return stored;
  }

  public async get(runId: string): Promise<RunIndexEntry | undefined> {
    const validId = assertValidRunId(runId);
    const entries = await this.#loadAll();
    const found = entries.get(validId);
    return found === undefined ? undefined : { ...found };
  }

  public async list(filter: RunIndexFilter = {}): Promise<readonly RunIndexEntry[]> {
    const entries = await this.#loadAll();
    return [...entries.values()]
      .filter((entry) => matchesFilter(entry, filter))
      .sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) || left.runId.localeCompare(right.runId),
      )
      .map((entry) => ({ ...entry }));
  }

  public async childrenOf(parentRunId: string): Promise<readonly RunIndexEntry[]> {
    const validParent = assertValidRunId(parentRunId);
    return this.list({ parentRunId: validParent });
  }

  public async delete(runId: string): Promise<boolean> {
    const validId = assertValidRunId(runId);
    const filePath = this.#filePath;
    if (filePath === undefined) {
      return this.#memory.delete(validId);
    }
    return this.#withIndexLock(filePath, async (entries) => {
      const removed = entries.delete(validId);
      if (removed) {
        await this.#writeEntries(filePath, entries);
      }
      return removed;
    });
  }

  async #loadAll(): Promise<Map<string, RunIndexEntry>> {
    if (this.#filePath === undefined) {
      return this.#memory;
    }
    const raw = await this.#loader.readOptionalJson(this.#filePath);
    return raw === undefined ? new Map() : parsePersistedIndex(raw, this.#filePath);
  }

  async #writeEntries(filePath: string, entries: Map<string, RunIndexEntry>): Promise<void> {
    const record: Record<string, RunIndexEntry> = {};
    for (const [key, entry] of entries) {
      record[key] = entry;
    }
    const payload: PersistedRunIndex = { version: 1, entries: record };
    await this.#writer.writeJson(filePath, payload);
  }

  async #withIndexLock<TResult>(
    filePath: string,
    operation: (entries: Map<string, RunIndexEntry>) => Promise<TResult>,
  ): Promise<TResult> {
    await mkdir(dirname(filePath), { recursive: true });
    const release = await lock(filePath, lockRetryOptions);
    try {
      const entries = await this.#loadAll();
      return await operation(entries);
    } finally {
      await release();
    }
  }
}
