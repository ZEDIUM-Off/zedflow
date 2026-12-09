import { foldEffectJournalLines, serializeEffectEvent } from '../durable/effect-journal-codec.ts';
import {
  type CheckpointBackend,
  type EffectJournalEvent,
  type EffectJournalState,
  type RequestAdmissionRecord,
  type RequestAdmissionResult,
  type RunLockHandle,
  type StoredCheckpoint,
  isRequestAdmissionRecord,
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

const assertRequestScopeKey = (scopeKey: string): void => {
  if (scopeKey.length === 0) {
    throw new Error('Request scopeKey must be a non-empty string');
  }
};

export class MemoryCheckpointBackend implements CheckpointBackend {
  public readonly kind = 'memory' as const;
  readonly #records = new Map<string, string>();
  readonly #effects = new Map<string, string[]>();
  readonly #requests = new Map<string, string>();
  readonly #locks = new Map<string, Promise<void>>();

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
    const lines = this.#effects.get(validId);
    return lines === undefined
      ? undefined
      : foldEffectJournalLines(lines.join(''), `memory:${validId}`);
  }

  public async repairEffects(runId: string): Promise<void> {
    // In-memory appends cannot leave a torn tail.
    assertValidRunId(runId);
  }

  public async appendEffectEvent(runId: string, event: EffectJournalEvent): Promise<void> {
    const validId = assertValidRunId(runId);
    const lines = this.#effects.get(validId) ?? [];
    lines.push(serializeEffectEvent(event));
    this.#effects.set(validId, lines);
  }

  public async loadRequest(scopeKey: string): Promise<RequestAdmissionRecord | undefined> {
    assertRequestScopeKey(scopeKey);
    const raw = this.#requests.get(scopeKey);
    return raw === undefined ? undefined : (JSON.parse(raw) as RequestAdmissionRecord);
  }

  public async admitRequest(
    scopeKey: string,
    record: RequestAdmissionRecord,
  ): Promise<RequestAdmissionResult> {
    assertRequestScopeKey(scopeKey);
    if (!isRequestAdmissionRecord(record)) {
      throw new Error(`Invalid request admission record for "${scopeKey}"`);
    }
    const existing = this.#requests.get(scopeKey);
    if (existing !== undefined) {
      return { admitted: false, record: JSON.parse(existing) as RequestAdmissionRecord };
    }
    const serialized = JSON.stringify(record);
    this.#requests.set(scopeKey, serialized);
    return { admitted: true, record: JSON.parse(serialized) as RequestAdmissionRecord };
  }

  public async acquireRunLock(runId: string): Promise<RunLockHandle> {
    const validId = assertValidRunId(runId);
    const previous = this.#locks.get(validId) ?? Promise.resolve();
    let releaseCurrent: (() => void) | undefined;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    const tail = previous.then(() => current);
    this.#locks.set(validId, tail);
    await previous;
    let released = false;
    return async () => {
      if (!released) {
        released = true;
        releaseCurrent?.();
        if (this.#locks.get(validId) === tail) {
          this.#locks.delete(validId);
        }
      }
    };
  }
}

export const openMemoryBackend = (): MemoryCheckpointBackend => new MemoryCheckpointBackend();
