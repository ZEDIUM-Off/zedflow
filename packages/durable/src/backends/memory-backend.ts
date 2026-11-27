import {
  type CheckpointBackend,
  type EffectJournalState,
  type RequestAdmissionRecord,
  type StoredCheckpoint,
  isStoredCheckpoint,
} from './contract.ts';
import { assertValidRunId } from './layout.ts';

const parseClonedCheckpoint = (raw: string, runId: string): StoredCheckpoint => {
  const parsed: unknown = JSON.parse(raw);
  if (!isStoredCheckpoint(parsed)) {
    throw new Error(`Corrupted in-memory checkpoint for run "${runId}"`);
  }
  return parsed;
};

export class MemoryCheckpointBackend implements CheckpointBackend {
  public readonly kind = 'memory' as const;
  readonly #records = new Map<string, string>();
  readonly #effects = new Map<string, string>();
  readonly #requests = new Map<string, string>();

  public async load(runId: string): Promise<StoredCheckpoint | undefined> {
    const validId = assertValidRunId(runId);
    const raw = this.#records.get(validId);
    if (raw === undefined) {
      return undefined;
    }
    return parseClonedCheckpoint(raw, validId);
  }

  public async save(record: StoredCheckpoint): Promise<void> {
    const validId = assertValidRunId(record.runId);
    const serialized = JSON.stringify(record);
    parseClonedCheckpoint(serialized, validId);
    this.#records.set(validId, serialized);
  }

  public async list(): Promise<readonly string[]> {
    return [...this.#records.keys()].sort();
  }

  public async delete(runId: string): Promise<boolean> {
    const validId = assertValidRunId(runId);
    return this.#records.delete(validId);
  }

  public async loadEffects(runId: string): Promise<EffectJournalState | undefined> {
    const validId = assertValidRunId(runId);
    const raw = this.#effects.get(validId);
    return raw === undefined ? undefined : (JSON.parse(raw) as EffectJournalState);
  }

  public async saveEffects(runId: string, state: EffectJournalState): Promise<void> {
    const validId = assertValidRunId(runId);
    this.#effects.set(validId, JSON.stringify(state));
  }

  public async loadRequest(scopeKey: string): Promise<RequestAdmissionRecord | undefined> {
    const raw = this.#requests.get(scopeKey);
    return raw === undefined ? undefined : (JSON.parse(raw) as RequestAdmissionRecord);
  }

  public async saveRequest(scopeKey: string, record: RequestAdmissionRecord): Promise<void> {
    this.#requests.set(scopeKey, JSON.stringify(record));
  }
}

export const openMemoryBackend = (): MemoryCheckpointBackend => new MemoryCheckpointBackend();
