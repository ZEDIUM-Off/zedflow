import { appendFile, mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { AtomicConfigWriter, JsonConfigLoader } from '@zf/config';
import { type LockOptions, lock } from 'proper-lockfile';
import { serializeEffectEvent } from '../durable/effect-journal-codec.ts';
import {
  type CheckpointBackend,
  type EffectJournalEvent,
  type EffectJournalState,
  type RequestAdmissionRecord,
  type RequestAdmissionResult,
  type RunLockHandle,
  type StoredCheckpoint,
  isStoredCheckpoint,
} from './contract.ts';
import { loadFsEffects, repairFsEffects } from './fs-effects.ts';
import { hasErrorCode, hasFile, readRunsDir } from './fs-files.ts';
import { FsRequestStore } from './fs-request-store.ts';
import { RunLayout, assertValidRunId, isValidRunId } from './layout.ts';

export interface FsCheckpointBackendOptions {
  readonly layout: RunLayout;
  readonly writer?: AtomicConfigWriter;
  readonly loader?: JsonConfigLoader;
}

const lockRetryOptions: LockOptions = {
  realpath: false,
  retries: { retries: 10, minTimeout: 10, maxTimeout: 100 },
};

export class FsCheckpointBackend implements CheckpointBackend {
  public readonly kind = 'fs' as const;
  public readonly layout: RunLayout;
  readonly #writer: AtomicConfigWriter;
  readonly #loader: JsonConfigLoader;
  readonly #requests: FsRequestStore;

  public constructor(options: FsCheckpointBackendOptions) {
    this.layout = options.layout;
    this.#writer = options.writer ?? new AtomicConfigWriter();
    this.#loader = options.loader ?? new JsonConfigLoader();
    this.#requests = new FsRequestStore(this.layout, this.#loader);
  }

  public async load(runId: string): Promise<StoredCheckpoint | undefined> {
    const file = this.layout.checkpointFile(runId);
    const parsed = await this.#loader.readOptionalJson(file);
    if (parsed === undefined) {
      return undefined;
    }
    if (!isStoredCheckpoint(parsed)) {
      throw new Error(`Invalid stored checkpoint record in "${file}"`);
    }
    return parsed;
  }

  public async save(record: StoredCheckpoint): Promise<void> {
    const validId = assertValidRunId(record.runId);
    await this.#writer.writeJson(this.layout.checkpointFile(validId), record);
  }

  public async list(): Promise<readonly string[]> {
    const entries = await readRunsDir(this.layout.runsDir);
    const candidates = entries
      .filter(
        (entry) => entry.isDirectory() && entry.name !== '_requests' && isValidRunId(entry.name),
      )
      .map((entry) => entry.name);
    const checks = await Promise.all(
      candidates.map(async (name) =>
        (await hasFile(this.layout.checkpointFile(name))) ? name : '',
      ),
    );
    return checks.filter((name) => name.length > 0).sort();
  }

  public async delete(runId: string): Promise<boolean> {
    const file = this.layout.checkpointFile(assertValidRunId(runId));
    try {
      await unlink(file);
      return true;
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) {
        return false;
      }
      throw error;
    }
  }

  public async loadEffects(runId: string): Promise<EffectJournalState | undefined> {
    return loadFsEffects(this.layout.effectsFile(runId));
  }

  public async repairEffects(runId: string): Promise<void> {
    await repairFsEffects(this.layout.effectsFile(runId));
  }

  public async appendEffectEvent(runId: string, event: EffectJournalEvent): Promise<void> {
    const validId = assertValidRunId(runId);
    await mkdir(this.layout.runDir(validId), { recursive: true });
    await appendFile(this.layout.effectsFile(validId), serializeEffectEvent(event), 'utf8');
  }

  public async loadRequest(scopeKey: string): Promise<RequestAdmissionRecord | undefined> {
    return this.#requests.loadRequest(scopeKey);
  }

  public async admitRequest(
    scopeKey: string,
    record: RequestAdmissionRecord,
  ): Promise<RequestAdmissionResult> {
    return this.#requests.admitRequest(scopeKey, record);
  }

  public async acquireRunLock(runId: string): Promise<RunLockHandle> {
    const validId = assertValidRunId(runId);
    const target = this.layout.runLockTarget(validId);
    await mkdir(target, { recursive: true });
    const release = await lock(target, {
      ...lockRetryOptions,
      lockfilePath: join(target, '.run.lock'),
    });
    let released = false;
    return async () => {
      if (!released) {
        released = true;
        await release();
      }
    };
  }
}

export const openFsBackend = (runsDir: string): FsCheckpointBackend =>
  new FsCheckpointBackend({ layout: new RunLayout(runsDir) });
