import {
  ConfigResolver,
  ConfigValidationError,
  type ConfigIssue,
  parseEnvOverrides,
  type ProvenanceEntry,
} from '@zf/config';
import { z } from 'zod';
import { parseCliArgs, type ParsedCliArgs } from '../args/parser.ts';
import { type DiscoveredMachine, MachineCatalog } from '../discovery/catalog.ts';
import { TsModuleLoader } from '../loader/ts-loader.ts';
import type { CliContext } from './context.ts';
import { parseMachineConfig, readMachineConfigContract } from './machine-config.ts';
import { buildCliOverrides } from './run-options.ts';

const resolvedConfigSchema = z.record(z.string(), z.unknown());

export interface ResolvedConfigResult {
  readonly value: Record<string, unknown>;
  readonly provenance: Readonly<Record<string, ProvenanceEntry>>;
}

const collectIssues = (error: unknown, file?: string): readonly ConfigIssue[] =>
  error instanceof ConfigValidationError
    ? error.issues
    : [
        {
          path: '',
          message: error instanceof Error ? error.message : String(error),
          code: 'load_error',
          ...(file !== undefined ? { file } : {}),
        },
      ];

const validateMachineResult = (
  entry: DiscoveredMachine,
  resolved: ResolvedConfigResult,
): ResolvedConfigResult => {
  try {
    return {
      ...resolved,
      value: { ...resolved.value, ...parseMachineConfig(entry, resolved.value) },
    };
  } catch (error: unknown) {
    if (!(error instanceof ConfigValidationError)) {
      throw error;
    }
    const issues = error.issues.map((issue) => {
      const origin = resolved.provenance[issue.path];
      return origin === undefined ? issue : { ...issue, file: origin.source, scope: origin.scope };
    });
    throw new ConfigValidationError(issues);
  }
};

export class ConfigDocumentStore {
  readonly #loader = new TsModuleLoader(true);
  readonly #resolver = new ConfigResolver();

  public async resolveCurrent(
    ctx: CliContext,
    parsed: ParsedCliArgs,
    machineId: string | undefined,
  ): Promise<ResolvedConfigResult> {
    const entry =
      machineId === undefined ? undefined : await new MachineCatalog(ctx.paths).get(machineId);
    if (machineId !== undefined && entry === undefined) {
      throw new Error(`Machine "${machineId}" not found`);
    }
    return this.resolveEntry(ctx, parsed, entry);
  }

  public async resolveEntry(
    ctx: CliContext,
    parsed: ParsedCliArgs,
    entry: DiscoveredMachine | undefined,
  ): Promise<ResolvedConfigResult> {
    const globalSource = ctx.paths.configFile('global');
    const projectSource = ctx.paths.configFile('project');
    const globalConfig = await this.#loader.loadZedflowConfig(
      globalSource,
      'global',
      ctx.paths.cacheDir('project'),
    );
    const projectConfig = await this.#loader.loadZedflowConfig(
      projectSource,
      'project',
      ctx.paths.cacheDir('project'),
    );
    const resolved = this.#resolver.resolve({
      schema: resolvedConfigSchema,
      machineId: entry?.id,
      schemaDefaults: readMachineConfigContract(entry)?.defaults,
      globalConfig,
      globalSource,
      projectConfig,
      projectSource,
      envOverrides: parseEnvOverrides(ctx.env),
      cliOverrides: buildCliOverrides(parsed.flags),
    });
    return entry === undefined ? resolved : validateMachineResult(entry, resolved);
  }

  public async validateAll(ctx: CliContext, machineId?: string): Promise<readonly ConfigIssue[]> {
    const issues: ConfigIssue[] = [];
    await this.#validateRoots(ctx, issues);
    if (issues.length > 0) {
      return issues;
    }
    try {
      const catalog = new MachineCatalog(ctx.paths);
      const entries =
        machineId === undefined ? await catalog.list() : [await catalog.get(machineId)];
      await this.#validateEntries(ctx, entries, issues);
    } catch (error: unknown) {
      issues.push(...collectIssues(error));
    }
    return issues;
  }

  async #validateRoots(ctx: CliContext, issues: ConfigIssue[]): Promise<void> {
    for (const scope of ['global', 'project'] as const) {
      const file = ctx.paths.configFile(scope);
      try {
        await this.#loader.loadZedflowConfig(file, scope, ctx.paths.cacheDir('project'));
      } catch (error: unknown) {
        issues.push(...collectIssues(error, file));
      }
    }
  }

  async #validateEntries(
    ctx: CliContext,
    entries: readonly (DiscoveredMachine | undefined)[],
    issues: ConfigIssue[],
  ): Promise<void> {
    for (const entry of entries) {
      try {
        if (entry === undefined) {
          throw new Error('Requested machine not found');
        }
        await this.resolveEntry(ctx, parseCliArgs(['config', 'validate']), entry);
      } catch (error: unknown) {
        issues.push(...collectIssues(error, entry?.source));
      }
    }
  }
}
