import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { CodemodeCall } from '@zf/tools';

export interface CodeWorkspace {
  readonly files: Readonly<Record<string, string>>;
  readonly entry: string;
  readonly snippet: boolean;
  readonly store: Readonly<Record<string, unknown>>;
}

export interface CodeTrace {
  readonly parent?: string;
  readonly toolCallId: string;
  readonly ok: boolean;
  readonly text: string;
  readonly calls: readonly CodemodeCall[];
  readonly output?: unknown;
  readonly outputTruncated?: boolean;
}

interface Manifest extends Omit<CodeWorkspace, 'store'> {
  readonly store: string;
  readonly trace: CodeTrace;
}

export const archivedOutput = (
  output: unknown,
): { output?: unknown; outputTruncated?: boolean } => {
  if (output === undefined) {
    return {};
  }
  return Buffer.byteLength(JSON.stringify(output)) <= 4 * 1024 * 1024
    ? { output }
    : { outputTruncated: true };
};

const digest = (text: string): string => createHash('sha256').update(text).digest('hex');

/** A revision is an opaque host-side cursor. Never accept one from model arguments. */
export class CodeArchive {
  readonly #directory: string | undefined;
  readonly #memory = new Map<string, Buffer>();

  public constructor(directory?: string) {
    this.#directory = directory;
  }

  public save(workspace: CodeWorkspace, trace: CodeTrace): string {
    const files = Object.fromEntries(
      Object.entries(workspace.files).map(([file, source]) => [file, this.#put(source)]),
    );
    const store = this.#put(JSON.stringify(workspace.store));
    return this.#put(JSON.stringify({ ...workspace, files, store, trace }));
  }

  public read(revision: string): CodeWorkspace & { readonly trace: CodeTrace } {
    const manifest = JSON.parse(this.#get(revision)) as Manifest;
    const files = Object.fromEntries(
      Object.entries(manifest.files).map(([file, key]) => [file, this.#get(key)]),
    );
    return {
      ...manifest,
      files,
      store: JSON.parse(this.#get(manifest.store)) as CodeWorkspace['store'],
    };
  }

  #put(text: string): string {
    const key = digest(text);
    if (this.#directory === undefined) {
      if (!this.#memory.has(key)) {
        this.#memory.set(key, gzipSync(text));
      }
      return key;
    }
    const file = join(this.#directory, key);
    if (!existsSync(file)) {
      mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
      const temp = `${file}.${randomUUID()}`;
      writeFileSync(temp, gzipSync(text), { flag: 'wx', mode: 0o600 });
      renameSync(temp, file);
    }
    return key;
  }

  #get(key: string): string {
    if (!/^[a-f0-9]{64}$/.test(key)) {
      throw new Error('Invalid code revision');
    }
    if (this.#directory !== undefined && !existsSync(join(this.#directory, key))) {
      throw new Error('Missing code revision. Use reset: true to start a new workspace.');
    }
    const blob =
      this.#directory === undefined
        ? this.#memory.get(key)
        : readFileSync(join(this.#directory, key));
    if (!blob) {
      throw new Error('Missing code revision. Use reset: true to start a new workspace.');
    }
    const text = gunzipSync(blob, { maxOutputLength: 16 * 1024 * 1024 }).toString();
    if (digest(text) !== key) {
      throw new Error('Corrupt code archive');
    }
    return text;
  }
}

// The lifetime of an ephemeral archive follows its XState system, not its shared machine definition.
const ephemeral = new WeakMap<object, CodeArchive>();
export const archiveFor = (system: object): CodeArchive => {
  const archive = ephemeral.get(system) ?? new CodeArchive();
  ephemeral.set(system, archive);
  return archive;
};
