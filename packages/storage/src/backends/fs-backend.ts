import { access, mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { AtomicConfigWriter, JsonConfigLoader } from '@zf/config';
import { type LockOptions, lock } from 'proper-lockfile';
import { type CheckpointBackend, type StoredCheckpoint, isStoredCheckpoint } from './contract.ts';
import { type RunLayout, assertValidRunId, isValidRunId } from './layout.ts';

export interface FsCheckpointBackendOptions {
  readonly layout: RunLayout;
  readonly writer?: AtomicConfigWriter;
  readonly loader?: JsonConfigLoader;
}

const lockRetryOptions: LockOptions = {
  realpath: false,
  retries: { retries: 10, minTimeout: 10, maxTimeout: 100 },
};

const isNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const hasFile = async (filePath: string): Promise<boolean> => {
  try {
    await access(filePath);
    return true;
  } catch (error) {
    if (isNotFoundError(error)) {
      return false;
    }
    throw error;
  }
};

export class FsCheckpointBackend implements CheckpointBackend {
  public readonly kind = 'fs' as const;
  readonly #layout: RunLayout;
  readonly #writer: AtomicConfigWriter;
  readonly #loader: JsonConfigLoader;

  public constructor(options: FsCheckpointBackendOptions) {
    this.#layout = options.layout;
    this.#writer = options.writer ?? new AtomicConfigWriter();
    this.#loader = options.loader ?? new JsonConfigLoader();
  }

  public async load(runId: string): Promise<StoredCheckpoint | undefined> {
    const file = this.#layout.checkpointFile(runId);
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
    const file = this.#layout.checkpointFile(validId);
    await this.#withRunLock(validId, async () => {
      await this.#writer.writeJson(file, record);
    });
  }

  public async list(): Promise<readonly string[]> {
    const entries = await this.#readRunsDir();
    const runIds: string[] = [];
    for (const entry of entries) {
      if (entry.isDirectory() && isValidRunId(entry.name)) {
        if (await hasFile(this.#layout.checkpointFile(entry.name))) {
          runIds.push(entry.name);
        }
      }
    }
    return runIds.sort();
  }

  public async delete(runId: string): Promise<boolean> {
    const validId = assertValidRunId(runId);
    const file = this.#layout.checkpointFile(validId);
    return this.#withRunLock(validId, async () => {
      try {
        await unlink(file);
        return true;
      } catch (error) {
        if (isNotFoundError(error)) {
          return false;
        }
        throw error;
      }
    });
  }

  async #readRunsDir(): Promise<
    readonly { readonly name: string; readonly isDirectory: () => boolean }[]
  > {
    try {
      return await readdir(this.#layout.runsDir, { withFileTypes: true });
    } catch (error) {
      if (isNotFoundError(error)) {
        return [];
      }
      throw error;
    }
  }

  async #withRunLock<TResult>(runId: string, operation: () => Promise<TResult>): Promise<TResult> {
    await mkdir(this.#layout.runsDir, { recursive: true });
    const target = this.#layout.checkpointFile(runId);
    const lockfilePath = join(this.#layout.runsDir, `.${runId}.checkpoint.lock`);
    const release = await lock(target, { ...lockRetryOptions, lockfilePath });
    try {
      return await operation();
    } finally {
      await release();
    }
  }
}
