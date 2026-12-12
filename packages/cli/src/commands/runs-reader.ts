import { join } from 'node:path';
import { CodeArchive } from '@zf/kit';
import {
  aggregateRunTreeUsage,
  type EffectJournalEntry,
  type EffectJournalState,
  type FsCheckpointBackend,
  openFsBackend,
  RunIndex,
  type RunIndexEntry,
  type RunStatus,
  type StoredCheckpoint,
  type RunTreeUsageSummary,
  type RunUsageSummary,
} from '@zf/durable';
import {
  summarizeEffects,
  readSnapshotFields,
  readRevision,
  readTraceFile,
  parseTraceLines,
} from './runs-details.ts';
import { buildRunForest, buildRunNode } from './runs-tree.ts';

export interface EffectSummary {
  readonly effectKey: string;
  readonly status: EffectJournalEntry['status'];
  readonly replayPolicy: EffectJournalEntry['recordedPolicy'];
  readonly attempts: number;
  readonly interruptionReason?: 'interrupted' | 'restart_limit';
  readonly error?: string;
}

export interface RunTreeNode {
  readonly run: RunIndexEntry;
  readonly usage: RunTreeUsageSummary;
  readonly children: readonly RunTreeNode[];
}

export interface RunInspectPayload {
  readonly revision?: string;
  readonly runId: string;
  readonly machineId: string;
  readonly status: string;
  readonly state: unknown;
  readonly steps: number;
  readonly effects: readonly EffectSummary[];
  readonly children: readonly RunTreeNode[];
  readonly selfUsage: RunUsageSummary;
  readonly childrenUsage: RunUsageSummary;
  readonly totalUsage: RunUsageSummary;
  readonly childActorId?: string;
  readonly parentRunId?: string;
  readonly savedAt?: string;
}

export interface RunListQuery {
  readonly status?: RunStatus;
  readonly machineId?: string;
  readonly limit?: number;
}

export class RunStoreReader {
  readonly #backend: FsCheckpointBackend;
  readonly #index: RunIndex;

  public constructor(runsDir: string) {
    this.#backend = openFsBackend(runsDir);
    this.#index = new RunIndex({ runsDir });
  }

  public get runsDir(): string {
    return this.#backend.layout.runsDir;
  }

  public async listFlat(query: RunListQuery = {}): Promise<readonly RunIndexEntry[]> {
    const all = await this.#index.list({
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.machineId !== undefined ? { machineId: query.machineId } : {}),
    });
    return query.limit !== undefined ? all.slice(0, query.limit) : all;
  }

  public async inspect(runId: string): Promise<RunInspectPayload | undefined> {
    const [checkpoint, allEntries] = await Promise.all([
      this.#backend.load(runId),
      this.#index.list(),
    ]);
    const entry = allEntries.find((run) => run.runId === runId);
    if (checkpoint === undefined && entry === undefined) {
      return undefined;
    }
    const children = allEntries
      .filter((run) => run.parentRunId === runId)
      .map((run) => buildRunNode(run, allEntries));
    const usage = aggregateRunTreeUsage(allEntries, runId);
    const effectsState = await this.#backend.loadEffects(runId);
    return this.#buildPayload(runId, checkpoint, entry, { children, usage, effectsState });
  }

  public async listTree(query: RunListQuery = {}): Promise<readonly RunTreeNode[]> {
    const allEntries = await this.#index.list();
    const entries = allEntries.filter(
      (entry) =>
        (query.status === undefined || entry.status === query.status) &&
        (query.machineId === undefined || entry.machineId === query.machineId),
    );
    const roots = buildRunForest(entries, allEntries);
    return query.limit === undefined ? roots : roots.slice(0, query.limit);
  }

  /** Local archive access is deliberately separate from public run projections. */
  public async code(
    runId: string,
  ): Promise<(ReturnType<CodeArchive['read']> & { runId: string; revision: string }) | undefined> {
    const revision = (await this.inspect(runId))?.revision;
    if (!revision) {
      return undefined;
    }
    return { runId, revision, ...new CodeArchive(join(this.runsDir, '.code')).read(revision) };
  }

  public async trace(runId: string, limit?: number): Promise<readonly unknown[] | undefined> {
    const raw = await readTraceFile(this.#backend.layout.traceFile(runId));
    if (raw === undefined && !(await this.#exists(runId))) {
      return undefined;
    }
    const events = parseTraceLines(raw);
    return limit !== undefined ? events.slice(-limit) : events;
  }

  async #exists(runId: string): Promise<boolean> {
    const [checkpoint, entry] = await Promise.all([
      this.#backend.load(runId),
      this.#index.get(runId),
    ]);
    return checkpoint !== undefined || entry !== undefined;
  }

  #buildPayload(
    runId: string,
    checkpoint: StoredCheckpoint | undefined,
    entry: RunIndexEntry | undefined,
    related: {
      readonly children: readonly RunTreeNode[];
      readonly usage: RunTreeUsageSummary;
      readonly effectsState: EffectJournalState | undefined;
    },
  ): RunInspectPayload {
    const snap = readSnapshotFields(checkpoint);
    const revision = readRevision(checkpoint);
    return {
      runId,
      machineId: entry?.machineId ?? checkpoint?.machineId ?? 'unknown',
      status: entry?.status ?? snap.status,
      state: snap.value,
      ...(revision ? { revision } : {}),
      steps: this.#readSteps(checkpoint, entry),
      effects: summarizeEffects(related.effectsState),
      children: related.children,
      ...related.usage,
      ...this.#readOptionalMeta(checkpoint, entry),
    };
  }

  #readSteps(checkpoint: StoredCheckpoint | undefined, entry: RunIndexEntry | undefined): number {
    if (checkpoint !== undefined) {
      return checkpoint.checkpoint.nextTransitionIndex;
    }
    return entry?.checkpointCount ?? 0;
  }

  #readOptionalMeta(
    checkpoint: StoredCheckpoint | undefined,
    entry: RunIndexEntry | undefined,
  ): { readonly parentRunId?: string; readonly childActorId?: string; readonly savedAt?: string } {
    return {
      ...(entry?.childActorId !== undefined ? { childActorId: entry.childActorId } : {}),
      ...(entry?.parentRunId !== undefined ? { parentRunId: entry.parentRunId } : {}),
      ...(checkpoint?.savedAt !== undefined ? { savedAt: checkpoint.savedAt } : {}),
    };
  }
}
