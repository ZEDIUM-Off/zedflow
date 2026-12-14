import type { ZodType } from 'zod';
import { ConfigValidationError, toConfigIssues } from '../schema/errors.ts';
import type { ZedflowConfigInput } from '../schema/zedflow-config.ts';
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
  readonly schemaModelExplicit?: boolean | undefined;
  readonly schemaDefaults?: Readonly<Record<string, unknown>> | undefined;
  readonly globalConfig?: ZedflowConfigInput | undefined;
  readonly globalSource?: string | undefined;
  readonly projectConfig?: ZedflowConfigInput | undefined;
  readonly projectSource?: string | undefined;
  readonly envOverrides?: Readonly<Record<string, unknown>> | undefined;
  readonly cliOverrides?: Readonly<Record<string, unknown>> | undefined;
}

export interface ResolvedConfig<TOutput> {
  readonly value: TOutput;
  readonly provenance: Readonly<Record<string, ProvenanceEntry>>;
}

const stripConfigSections = (config?: ZedflowConfigInput): Record<string, unknown> | undefined => {
  if (!config) {
    return undefined;
  }
  const {
    defaultCommand: _defaultCommand,
    roots: _roots,
    machines: _machines,
    machineConfigs: _machineConfigs,
    defaults,
    ...rest
  } = config;
  return defaults ? mergeRecords(defaults, rest) : rest;
};

const readMachineConfig = (
  config: ZedflowConfigInput | undefined,
  machineId: string | undefined,
): Readonly<Record<string, unknown>> | undefined =>
  machineId !== undefined ? config?.machineConfigs?.[machineId] : undefined;

const makeLayer = (
  level: ConfigLevel,
  scope: ProvenanceOrigin['scope'],
  source: string,
  values?: Readonly<Record<string, unknown>>,
): CascadeLayer => ({ origin: { level, scope, source }, values });

const buildCascadeLayers = <TOutput>(input: ResolveInput<TOutput>): readonly CascadeLayer[] => {
  const globalFile = input.globalSource ?? '~/.zedflow/zedflow.config.ts';
  const projectFile = input.projectSource ?? 'zedflow.config.ts';
  return [
    makeLayer('schema-default', 'builtin', 'schema', input.schemaDefaults),
    makeLayer('global', 'global', globalFile, stripConfigSections(input.globalConfig)),
    makeLayer(
      'global',
      'global',
      globalFile,
      readMachineConfig(input.globalConfig, input.machineId),
    ),
    makeLayer('project', 'project', projectFile, stripConfigSections(input.projectConfig)),
    makeLayer(
      'project',
      'project',
      projectFile,
      readMachineConfig(input.projectConfig, input.machineId),
    ),
    makeLayer('cli', 'env', 'env', input.envOverrides),
    makeLayer('cli', 'cli', 'cli', input.cliOverrides),
  ];
};

const modelOriginKey = (name: string, value: unknown): string =>
  typeof value === 'object' ? `${name}.provider` : name;

const applyModelDefault = (
  merged: Record<string, unknown>,
  tracker: ProvenanceTracker,
  schemaModelExplicit = false,
): void => {
  const origin = tracker.get(modelOriginKey('model', merged['model']));
  if (
    merged['defaultModel'] === undefined ||
    (merged['model'] !== undefined && (schemaModelExplicit || origin?.level !== 'schema-default'))
  ) {
    return;
  }
  merged['model'] = merged['defaultModel'];
  const source = tracker.get(modelOriginKey('defaultModel', merged['defaultModel']));
  if (source) {
    tracker.record({ model: merged['model'] }, source);
  }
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
    applyModelDefault(merged, tracker, input.schemaModelExplicit);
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
