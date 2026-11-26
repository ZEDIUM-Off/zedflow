import type { ConfigScope } from '../schema/errors.ts';

export type ConfigLevel =
  | 'schema-default'
  | 'machine-default'
  | 'global-settings'
  | 'global-machine'
  | 'project-settings'
  | 'project-machine'
  | 'cli-override';

export interface ProvenanceOrigin {
  readonly level: ConfigLevel;
  readonly scope: ConfigScope;
  readonly source: string;
}

export interface ProvenanceEntry extends ProvenanceOrigin {
  readonly path: string;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const collectLeafPaths = (record: Readonly<Record<string, unknown>>, prefix: string): string[] => {
  const paths: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined) {
      continue;
    }
    const next = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value) && Object.keys(value).length > 0) {
      paths.push(...collectLeafPaths(value, next));
    } else {
      paths.push(next);
    }
  }
  return paths;
};

export class ProvenanceTracker {
  readonly #entries = new Map<string, ProvenanceEntry>();

  public record(data: Readonly<Record<string, unknown>>, origin: ProvenanceOrigin): void {
    for (const path of collectLeafPaths(data, '')) {
      this.#entries.set(path, { path, ...origin });
    }
  }

  public get(path: string): ProvenanceEntry | undefined {
    return this.#entries.get(path);
  }

  public snapshot(): Readonly<Record<string, ProvenanceEntry>> {
    return Object.fromEntries(this.#entries.entries());
  }
}
