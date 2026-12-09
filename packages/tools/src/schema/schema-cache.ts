import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type ts from 'typescript';

export const TOOL_SCHEMA_EXTRACTOR_VERSION = '2';

export interface CachedToolSchemaEntry {
  readonly version: string;
  readonly code: string;
  readonly transformed: boolean;
  readonly dependencies: readonly SchemaDependency[];
}

export interface ToolSchemaCacheOptions {
  readonly cacheDir?: string;
  readonly version?: string;
}

export interface SchemaDependency {
  readonly path: string;
  readonly hash: string;
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

export const collectSchemaDependencies = (program: ts.Program): readonly SchemaDependency[] =>
  program
    .getSourceFiles()
    .filter((file) => !program.isSourceFileDefaultLibrary(file))
    .map((file) => ({ path: resolve(file.fileName), hash: sha256(file.text) }));

export const computeSchemaCacheKey = (
  filePath: string,
  source: string,
  version = TOOL_SCHEMA_EXTRACTOR_VERSION,
): string => sha256(`${version}:${resolve(filePath)}:${source}`);

const parseDependencies = (value: unknown): readonly SchemaDependency[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const dependencies: SchemaDependency[] = [];
  for (const item of value as readonly unknown[]) {
    if (typeof item !== 'object' || item === null) {
      return undefined;
    }
    const record = item as Record<string, unknown>;
    if (typeof record['path'] !== 'string' || typeof record['hash'] !== 'string') {
      return undefined;
    }
    dependencies.push({ path: record['path'], hash: record['hash'] });
  }
  return dependencies;
};

const parseCacheEntry = (
  raw: string,
  expectedVersion: string,
): CachedToolSchemaEntry | undefined => {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return undefined;
    }
    const record = parsed as Record<string, unknown>;
    const dependencies = parseDependencies(record['dependencies']);
    if (
      dependencies === undefined ||
      record['version'] !== expectedVersion ||
      typeof record['code'] !== 'string' ||
      typeof record['transformed'] !== 'boolean'
    ) {
      return undefined;
    }
    return {
      version: record['version'],
      code: record['code'],
      transformed: record['transformed'],
      dependencies,
    };
  } catch {
    return undefined;
  }
};

export class ToolSchemaCache {
  readonly #cacheDir: string;
  readonly #version: string;

  public constructor(options: ToolSchemaCacheOptions = {}) {
    this.#cacheDir = resolve(
      options.cacheDir ?? join(process.cwd(), '.zedflow', 'cache', 'tool-schemas'),
    );
    this.#version = options.version ?? TOOL_SCHEMA_EXTRACTOR_VERSION;
  }

  public get cacheDir(): string {
    return this.#cacheDir;
  }

  public get(key: string): CachedToolSchemaEntry | undefined {
    try {
      const raw = readFileSync(join(this.#cacheDir, `${key}.json`), 'utf8');
      const entry = parseCacheEntry(raw, this.#version);
      return entry?.dependencies.every((dep) => sha256(readFileSync(dep.path, 'utf8')) === dep.hash)
        ? entry
        : undefined;
    } catch {
      return undefined;
    }
  }

  public set(key: string, entry: CachedToolSchemaEntry): void {
    const target = join(this.#cacheDir, `${key}.json`);
    const temp = join(this.#cacheDir, `.${key}.${randomBytes(6).toString('hex')}.tmp`);
    try {
      mkdirSync(this.#cacheDir, { recursive: true });
      writeFileSync(temp, `${JSON.stringify(entry)}\n`, 'utf8');
      renameSync(temp, target);
    } catch {
      try {
        unlinkSync(temp);
      } catch {
        // Ignore temp cleanup failure when cache directory is unwritable.
      }
    }
  }
}
