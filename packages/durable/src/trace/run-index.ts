import { AtomicConfigWriter, JsonConfigLoader } from '@zf/config';
import type { RunTreeUsageSummary, RunUsageSummary } from '../backends/contract.ts';
import { RunLayout, assertValidRunId } from '../backends/layout.ts';
import { listRunDirectories, matchesRunFilter, parseRunMeta, removeRunMeta } from './run-meta.ts';
import { aggregateRunTreeUsage } from './run-tree-usage.ts';

export type RunStatus = 'running' | 'waiting' | 'done' | 'error' | 'stopped';

export interface RunIndexEntry {
  readonly runId: string;
  readonly machineId: string;
  readonly machineVersion?: string;
  readonly parentRunId?: string;
  readonly childActorId?: string;
  readonly status: RunStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly checkpointCount: number;
  readonly selfUsage?: RunUsageSummary;
}

export interface RunIndexFilter {
  readonly machineId?: string;
  readonly parentRunId?: string;
  readonly status?: RunStatus;
}

export interface RunIndexOptions {
  readonly runsDir?: string;
  readonly writer?: AtomicConfigWriter;
  readonly loader?: JsonConfigLoader;
}

export class RunIndex {
  readonly #layout: RunLayout | undefined;
  readonly #writer: AtomicConfigWriter;
  readonly #loader: JsonConfigLoader;
  readonly #memory = new Map<string, RunIndexEntry>();

  public constructor(options: RunIndexOptions = {}) {
    this.#layout = options.runsDir === undefined ? undefined : new RunLayout(options.runsDir);
    this.#writer = options.writer ?? new AtomicConfigWriter();
    this.#loader = options.loader ?? new JsonConfigLoader();
  }

  public async upsert(entry: RunIndexEntry): Promise<RunIndexEntry> {
    const runId = assertValidRunId(entry.runId);
    const stored = structuredClone(parseRunMeta(entry, runId));
    if (this.#layout === undefined) {
      this.#memory.set(runId, stored);
    } else {
      await this.#writer.writeJson(this.#layout.metaFile(runId), stored);
    }
    return structuredClone(stored);
  }

  public async get(runId: string): Promise<RunIndexEntry | undefined> {
    const validId = assertValidRunId(runId);
    if (this.#layout === undefined) {
      return structuredClone(this.#memory.get(validId));
    }
    const raw = await this.#loader.readOptionalJson(this.#layout.metaFile(validId));
    return raw === undefined ? undefined : parseRunMeta(raw, validId);
  }

  public async list(filter: RunIndexFilter = {}): Promise<readonly RunIndexEntry[]> {
    const ids =
      this.#layout === undefined
        ? [...this.#memory.keys()]
        : await listRunDirectories(this.#layout.runsDir);
    const entries = await Promise.all(ids.map((id) => this.get(id)));
    return entries
      .filter(
        (entry): entry is RunIndexEntry => entry !== undefined && matchesRunFilter(entry, filter),
      )
      .sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) || left.runId.localeCompare(right.runId),
      );
  }

  public async childrenOf(parentRunId: string): Promise<readonly RunIndexEntry[]> {
    return this.list({ parentRunId: assertValidRunId(parentRunId) });
  }

  public async delete(runId: string): Promise<boolean> {
    const validId = assertValidRunId(runId);
    return this.#layout === undefined
      ? this.#memory.delete(validId)
      : removeRunMeta(this.#layout.metaFile(validId));
  }

  public async aggregateTreeUsage(runId: string): Promise<RunTreeUsageSummary> {
    return aggregateRunTreeUsage(await this.list(), assertValidRunId(runId));
  }
}
