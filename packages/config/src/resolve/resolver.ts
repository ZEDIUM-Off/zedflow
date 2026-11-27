import type { ZodType } from 'zod';
import { ConfigValidationError, toConfigIssues } from '../schema/errors.ts';
import type { SettingsFile } from '../schema/settings-schema.ts';
import { mergeRecords } from './merge.ts';
import {
  type ConfigLevel,
  type ProvenanceEntry,
  type ProvenanceOrigin,
  ProvenanceTracker,
} from './provenance.ts';

export interface CascadeLayer {
  readonly origin: ProvenanceOrigin;
  readonly values: Readonly<Record<string, unknown>> | undefined;
}

export interface ResolveInput<TOutput> {
  readonly schema: ZodType<TOutput>;
  readonly machineId?: string | undefined;
  readonly schemaDefaults?: Readonly<Record<string, unknown>> | undefined;
  readonly machineDefaults?: Readonly<Record<string, unknown>> | undefined;
  readonly globalSettings?: SettingsFile | undefined;
  readonly globalSource?: string | undefined;
  readonly projectSettings?: SettingsFile | undefined;
  readonly projectSource?: string | undefined;
  readonly cliOverrides?: Readonly<Record<string, unknown>> | undefined;
}

export interface ResolvedConfig<TOutput> {
  readonly value: TOutput;
  readonly provenance: Readonly<Record<string, ProvenanceEntry>>;
}

const stripMachineMap = (settings?: SettingsFile): Record<string, unknown> | undefined => {
  if (!settings) {
    return undefined;
  }
  const { machines: _ignored, packages: _packages, defaults, ...rest } = settings;
  return defaults ? mergeRecords(defaults, rest) : rest;
};

const readMachineSection = (
  settings: SettingsFile | undefined,
  machineId: string | undefined,
): Record<string, unknown> | undefined =>
  machineId !== undefined ? settings?.machines?.[machineId] : undefined;

const makeLayer = (
  level: ConfigLevel,
  scope: ProvenanceOrigin['scope'],
  source: string,
  values?: Readonly<Record<string, unknown>>,
): CascadeLayer => ({ origin: { level, scope, source }, values });

const buildCascadeLayers = <TOutput>(input: ResolveInput<TOutput>): readonly CascadeLayer[] => {
  const globalFile = input.globalSource ?? '~/.zedflow/settings.zf.json';
  const projectFile = input.projectSource ?? '.zedflow/settings.zf.json';
  return [
    makeLayer('schema-default', 'builtin', 'schema', input.schemaDefaults),
    makeLayer('machine-default', 'builtin', 'machine.zf.json', input.machineDefaults),
    makeLayer('global-settings', 'global', globalFile, stripMachineMap(input.globalSettings)),
    makeLayer(
      'global-machine',
      'global',
      globalFile,
      readMachineSection(input.globalSettings, input.machineId),
    ),
    makeLayer('project-settings', 'project', projectFile, stripMachineMap(input.projectSettings)),
    makeLayer(
      'project-machine',
      'project',
      projectFile,
      readMachineSection(input.projectSettings, input.machineId),
    ),
    makeLayer('cli-override', 'cli', 'cli', input.cliOverrides),
  ];
};

export class ConfigResolver {
  readonly #title: string;

  public constructor(title = 'Invalid resolved configuration') {
    this.#title = title;
  }

  public resolve<TOutput>(input: ResolveInput<TOutput>): ResolvedConfig<TOutput> {
    const tracker = new ProvenanceTracker();
    let merged: Record<string, unknown> = {};
    for (const layer of buildCascadeLayers(input)) {
      if (!layer.values) {
        continue;
      }
      merged = mergeRecords(merged, layer.values);
      tracker.record(layer.values, layer.origin);
    }
    const parsed = input.schema.safeParse(merged);
    if (!parsed.success) {
      throw this.#validationError(parsed.error, tracker);
    }
    return { value: parsed.data, provenance: tracker.snapshot() };
  }

  #validationError(
    error: Parameters<typeof toConfigIssues>[0],
    tracker: ProvenanceTracker,
  ): ConfigValidationError {
    const issues = toConfigIssues(error).map((issue) => {
      const origin = tracker.get(issue.path);
      return origin ? { ...issue, file: origin.source, scope: origin.scope } : issue;
    });
    return new ConfigValidationError(issues, this.#title);
  }
}
