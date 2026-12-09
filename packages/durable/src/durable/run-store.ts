import type { AnyActorLogic, Snapshot } from 'xstate';
import type { DurableCheckpoint, DurableExecution, DurableSnapshot } from 'xstate/durable';
import type { CheckpointBackend, StoredCheckpoint } from '../backends/contract.ts';
import { extractSelfUsage } from './usage-extract.ts';
import type { RunIndex, RunIndexEntry, RunStatus } from '../trace/run-index.ts';

export interface DurableRunStoreOptions {
  readonly backend: CheckpointBackend;
  readonly index: RunIndex;
  readonly now?: () => number;
}

export interface RunIdentity {
  readonly runId: string;
  readonly machineId: string;
  readonly machineVersion?: string;
  readonly parentRunId?: string;
  readonly childActorId?: string;
}

export const readSnapshotStatus = (snapshot: Snapshot<unknown>): Snapshot<unknown>['status'] =>
  snapshot.status;

const resolveActiveStatus = (status: Snapshot<unknown>['status']): RunStatus =>
  status === 'active' ? 'running' : status;

const assertMatchingIdentity = (stored: StoredCheckpoint, identity: RunIdentity): void => {
  if (stored.machineId !== identity.machineId) {
    throw new Error(
      `Checkpoint machineId "${stored.machineId}" does not match "${identity.machineId}"`,
    );
  }
  if (stored.machineVersion !== identity.machineVersion) {
    throw new Error(
      `Checkpoint machineVersion "${String(stored.machineVersion)}" does not match "${String(identity.machineVersion)}"`,
    );
  }
};

const optionalIdentityFields = (
  identity: RunIdentity,
  existing?: RunIndexEntry,
): Pick<RunIndexEntry, 'machineVersion' | 'parentRunId' | 'childActorId'> => {
  const parentRunId = existing?.parentRunId ?? identity.parentRunId;
  const childActorId = existing?.childActorId ?? identity.childActorId;
  return {
    ...(identity.machineVersion !== undefined ? { machineVersion: identity.machineVersion } : {}),
    ...(parentRunId !== undefined ? { parentRunId } : {}),
    ...(childActorId !== undefined ? { childActorId } : {}),
  };
};

export const toRunIdentity = <TLogic extends AnyActorLogic>(
  runId: string,
  durable: DurableExecution<TLogic>,
  parentRunId?: string,
  childActorId?: string,
): RunIdentity => ({
  runId,
  machineId: durable.machineId,
  ...(durable.machineVersion !== undefined ? { machineVersion: durable.machineVersion } : {}),
  ...(parentRunId !== undefined ? { parentRunId } : {}),
  ...(childActorId !== undefined ? { childActorId } : {}),
});

export class DurableRunStore {
  public readonly backend: CheckpointBackend;
  public readonly index: RunIndex;
  readonly #now: () => number;

  public constructor(options: DurableRunStoreOptions) {
    this.backend = options.backend;
    this.index = options.index;
    this.#now = options.now ?? Date.now;
  }

  public async saveCheckpoint<TLogic extends AnyActorLogic>(
    identity: RunIdentity,
    durable: DurableExecution<TLogic>,
    snapshot: DurableSnapshot<TLogic>,
    checkpoint = durable.checkpoint(snapshot, { embedChildren: true }),
  ): Promise<DurableCheckpoint> {
    const record: StoredCheckpoint = {
      runId: identity.runId,
      machineId: identity.machineId,
      ...(identity.machineVersion !== undefined ? { machineVersion: identity.machineVersion } : {}),
      savedAt: new Date(this.#now()).toISOString(),
      checkpoint,
    };
    await this.backend.save(record);
    await this.#upsertIndex(
      identity,
      resolveActiveStatus(readSnapshotStatus(snapshot)),
      1,
      extractSelfUsage(snapshot),
    );
    return checkpoint;
  }

  public async loadCheckpoint(identity: RunIdentity): Promise<DurableCheckpoint> {
    const stored = await this.backend.load(identity.runId);
    if (stored === undefined) {
      throw new Error(`No checkpoint found for run "${identity.runId}"`);
    }
    assertMatchingIdentity(stored, identity);
    return stored.checkpoint;
  }

  public async markStatus(identity: RunIdentity, status: RunStatus): Promise<void> {
    await this.#upsertIndex(identity, status, 0);
  }

  async #upsertIndex(
    identity: RunIdentity,
    status: RunStatus,
    delta: number,
    selfUsage?: RunIndexEntry['selfUsage'],
  ): Promise<void> {
    const nowIso = new Date(this.#now()).toISOString();
    const existing = await this.index.get(identity.runId);
    const usage = selfUsage ?? existing?.selfUsage;
    const entry: RunIndexEntry = {
      runId: identity.runId,
      machineId: identity.machineId,
      ...optionalIdentityFields(identity, existing),
      ...(usage !== undefined ? { selfUsage: usage } : {}),
      status,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
      checkpointCount: (existing?.checkpointCount ?? 0) + delta,
    };
    await this.index.upsert(entry);
  }
}
