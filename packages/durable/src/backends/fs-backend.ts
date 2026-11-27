import { access, mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { AtomicConfigWriter, JsonConfigLoader } from '@zf/config';
import { type LockOptions, lock } from 'proper-lockfile';
import {
  type CheckpointBackend,
  type EffectJournalState,
  type RequestAdmissionRecord,
  type StoredCheckpoint,
  isStoredCheckpoint,
} from './contract.ts';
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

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

const readRunsDir = async (
  runsDir: string,
): Promise<readonly { readonly name: string; readonly isDirectory: () => boolean }[]> => {
  try {
    return await readdir(runsDir, { withFileTypes: true });
  } catch (error) {
    if (isNotFoundError(error)) {
      return [];
    }
    throw error;
  }
};

const withFileLock = async <TResult>(
  runsDir: string,
  target: string,
  lockName: string,
  operation: () => Promise<TResult>,
): Promise<TResult> => {
  await mkdir(runsDir, { recursive: true });
  const lockfilePath = join(runsDir, lockName);
  const release = await lock(target, { ...lockRetryOptions, lockfilePath });
  try {
    return await operation();
  } finally {
    await release();
  }
};

const parseEffectsState = (parsed: unknown, file: string): EffectJournalState => {
  if (
    !isRecord(parsed) ||
    parsed['version'] !== 1 ||
    !isRecord(parsed['entries']) ||
    !isRecord(parsed['steps'])
  ) {
    throw new Error(`Invalid effect journal state in "${file}"`);
  }
  return parsed as unknown as EffectJournalState;
};

const parseRequestsMap = (
  parsed: unknown,
  file: string,
): Record<string, RequestAdmissionRecord> => {
  if (parsed === undefined) {
    return {};
  }
  if (!isRecord(parsed)) {
    throw new Error(`Invalid request admission table in "${file}"`);
  }
  return parsed as Record<string, RequestAdmissionRecord>;
};

export class FsCheckpointBackend implements CheckpointBackend {
  public readonly kind = 'fs' as const;
  public readonly layout: RunLayout;
  readonly #writer: AtomicConfigWriter;
  readonly #loader: JsonConfigLoader;

  public constructor(options: FsCheckpointBackendOptions) {
    this.layout = options.layout;
    this.#writer = options.writer ?? new AtomicConfigWriter();
    this.#loader = options.loader ?? new JsonConfigLoader();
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
    const file = this.layout.checkpointFile(validId);
    await withFileLock(this.layout.runsDir, file, `.${validId}.checkpoint.lock`, async () => {
      await this.#writer.writeJson(file, record);
    });
  }

  public async list(): Promise<readonly string[]> {
    const entries = await readRunsDir(this.layout.runsDir);
    const runIds: string[] = [];
    for (const entry of entries) {
      if (entry.isDirectory() && isValidRunId(entry.name)) {
        if (await hasFile(this.layout.checkpointFile(entry.name))) {
          runIds.push(entry.name);
        }
      }
    }
    return runIds.sort();
  }

  public async delete(runId: string): Promise<boolean> {
    const validId = assertValidRunId(runId);
    const file = this.layout.checkpointFile(validId);
    return withFileLock(this.layout.runsDir, file, `.${validId}.checkpoint.lock`, async () => {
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

  public async loadEffects(runId: string): Promise<EffectJournalState | undefined> {
    const file = this.layout.effectsFile(assertValidRunId(runId));
    const parsed = await this.#loader.readOptionalJson(file);
    return parsed === undefined ? undefined : parseEffectsState(parsed, file);
  }

  public async saveEffects(runId: string, state: EffectJournalState): Promise<void> {
    const validId = assertValidRunId(runId);
    const file = this.layout.effectsFile(validId);
    await withFileLock(this.layout.runsDir, file, `.${validId}.effects.lock`, async () => {
      await this.#writer.writeJson(file, state);
    });
  }

  public async loadRequest(scopeKey: string): Promise<RequestAdmissionRecord | undefined> {
    const file = this.layout.requestsFile();
    const table = parseRequestsMap(await this.#loader.readOptionalJson(file), file);
    return table[scopeKey];
  }

  public async saveRequest(scopeKey: string, record: RequestAdmissionRecord): Promise<void> {
    const file = this.layout.requestsFile();
    await withFileLock(this.layout.runsDir, file, '.requests.lock', async () => {
      const table = parseRequestsMap(await this.#loader.readOptionalJson(file), file);
      await this.#writer.writeJson(file, { ...table, [scopeKey]: record });
    });
  }
}

export const openFsBackend = (runsDir: string): FsCheckpointBackend =>
  new FsCheckpointBackend({ layout: new RunLayout(runsDir) });
