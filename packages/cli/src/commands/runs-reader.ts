import { readFile } from 'node:fs/promises';
import {
  type EffectJournalEntry,
  type EffectJournalState,
  type FsCheckpointBackend,
  openFsBackend,
  RunIndex,
  type RunIndexEntry,
  type RunStatus,
  type StoredCheckpoint,
} from '@zf/durable';

export interface EffectSummary {
  readonly effectKey: string;
  readonly status: EffectJournalEntry['status'];
  readonly replayPolicy: EffectJournalEntry['recordedPolicy'];
  readonly attempts: number;
  readonly interruptionReason?: 'interrupted' | 'restart_limit';
  readonly error?: string;
}

export interface RunInspectPayload {
  readonly runId: string;
  readonly machineId: string;
  readonly status: string;
  readonly state: unknown;
  readonly steps: number;
  readonly effects: readonly EffectSummary[];
  readonly children: readonly RunIndexEntry[];
  readonly parentRunId?: string;
  readonly savedAt?: string;
}

export interface RunListQuery {
  readonly status?: RunStatus;
  readonly machineId?: string;
  readonly limit?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readInterruptionReason = (
  entry: EffectJournalEntry,
): 'interrupted' | 'restart_limit' | undefined => {
  if (isRecord(entry.output)) {
    const outcome = entry.output['outcome'];
    if (outcome === 'interrupted' || outcome === 'restart_limit') {
      return outcome;
    }
  }
  if (entry.error?.includes('restart limit')) {
    return 'restart_limit';
  }
  return entry.error?.includes('interrupted') ? 'interrupted' : undefined;
};

const summarizeEffects = (state: EffectJournalState | undefined): readonly EffectSummary[] => {
  if (state === undefined) {
    return [];
  }
  return Object.values(state.entries)
    .sort((left, right) => left.key.localeCompare(right.key))
    .map((entry) => {
      const interruptionReason = readInterruptionReason(entry);
      return {
        effectKey: entry.key,
        status: entry.status,
        replayPolicy: entry.recordedPolicy,
        attempts: entry.attempts,
        ...(interruptionReason !== undefined ? { interruptionReason } : {}),
        ...(entry.error !== undefined ? { error: entry.error } : {}),
      };
    });
};

const readSnapshotFields = (
  checkpoint: StoredCheckpoint | undefined,
): { readonly status: string; readonly value: unknown } => {
  const snapshot: unknown = checkpoint?.checkpoint.snapshot;
  if (!isRecord(snapshot)) {
    return { status: 'unknown', value: null };
  }
  const status = typeof snapshot['status'] === 'string' ? snapshot['status'] : 'unknown';
  return { status, value: snapshot['value'] ?? null };
};

const readTraceFile = async (filePath: string): Promise<string | undefined> => {
  try {
    return await readFile(filePath, 'utf8');
  } catch (error: unknown) {
    if (isRecord(error) && error['code'] === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

const parseTraceLines = (raw: string | undefined): readonly unknown[] => {
  if (raw === undefined) {
    return [];
  }
  const events: unknown[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // Skip malformed JSONL lines cleanly.
    }
  }
  return events;
};

export class RunStoreReader {
  readonly #backend: FsCheckpointBackend;
  readonly #index: RunIndex;

  public constructor(runsDir: string) {
    this.#backend = openFsBackend(runsDir);
    this.#index = new RunIndex({ filePath: this.#backend.layout.indexFile() });
  }

  public get runsDir(): string {
    return this.#backend.layout.runsDir;
  }

  public async list(query: RunListQuery): Promise<readonly RunIndexEntry[]> {
    const all = await this.#index.list({
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.machineId !== undefined ? { machineId: query.machineId } : {}),
    });
    return query.limit !== undefined ? all.slice(0, query.limit) : all;
  }

  public async inspect(runId: string): Promise<RunInspectPayload | undefined> {
    const [checkpoint, entry] = await Promise.all([
      this.#backend.load(runId),
      this.#index.get(runId),
    ]);
    if (checkpoint === undefined && entry === undefined) {
      return undefined;
    }
    const [children, effectsState] = await Promise.all([
      this.#index.list({ parentRunId: runId }),
      this.#backend.loadEffects(runId),
    ]);
    return this.#buildPayload(runId, checkpoint, entry, { children, effectsState });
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
      readonly children: readonly RunIndexEntry[];
      readonly effectsState: EffectJournalState | undefined;
    },
  ): RunInspectPayload {
    const snap = readSnapshotFields(checkpoint);
    return {
      runId,
      machineId: entry?.machineId ?? checkpoint?.machineId ?? 'unknown',
      status: entry?.status ?? snap.status,
      state: snap.value,
      steps: this.#readSteps(checkpoint, entry),
      effects: summarizeEffects(related.effectsState),
      children: related.children,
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
  ): { readonly parentRunId?: string; readonly savedAt?: string } {
    return {
      ...(entry?.parentRunId !== undefined ? { parentRunId: entry.parentRunId } : {}),
      ...(checkpoint?.savedAt !== undefined ? { savedAt: checkpoint.savedAt } : {}),
    };
  }
}
