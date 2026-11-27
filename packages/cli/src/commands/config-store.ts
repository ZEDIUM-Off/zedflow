import {
  AtomicConfigWriter,
  ConfigResolver,
  type DiskScope,
  JsonConfigLoader,
  mergeRecords,
  parseEnvOverrides,
  parseSetFlags,
  parseSettingsFile,
  type ProvenanceEntry,
  type SettingsFile,
} from '@zf/config';
import { z } from 'zod';
import type { ParsedCliArgs } from '../args/parser.ts';
import { MachineCatalog } from '../discovery/catalog.ts';
import type { CliContext } from './context.ts';

const SETTINGS_TOP_KEYS = new Set([
  'model',
  'thinking',
  'tools',
  'durable',
  'authProfile',
  'auth',
  'packages',
  'defaults',
  'machines',
]);

const resolvedConfigSchema = z.record(z.string(), z.unknown());

export interface ResolvedConfigResult {
  readonly value: Record<string, unknown>;
  readonly provenance: Readonly<Record<string, ProvenanceEntry>>;
}

export interface SettingWriteResult {
  readonly scope: DiskScope;
  readonly file: string;
  readonly key: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeModelShorthand = (patch: Record<string, unknown>): Record<string, unknown> => {
  const rawModel = patch['model'];
  if (typeof rawModel !== 'string' || !rawModel.includes('/')) {
    return patch;
  }
  const slash = rawModel.indexOf('/');
  return {
    ...patch,
    model: { provider: rawModel.slice(0, slash).trim(), id: rawModel.slice(slash + 1).trim() },
  };
};

const normalizeSettingsPatch = (patch: Record<string, unknown>): Record<string, unknown> => {
  const normalized = normalizeModelShorthand(patch);
  const output: Record<string, unknown> = {};
  const extraDefaults: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(normalized)) {
    if (SETTINGS_TOP_KEYS.has(key)) {
      output[key] = value;
    } else {
      extraDefaults[key] = value;
    }
  }
  if (Object.keys(extraDefaults).length > 0) {
    const existing = isRecord(output['defaults']) ? output['defaults'] : {};
    output['defaults'] = mergeRecords(existing, extraDefaults);
  }
  return output;
};

export const buildSettingsPatch = (
  assignment: string,
  machineId: string | undefined,
): Record<string, unknown> => {
  const parsed = parseSetFlags([assignment]);
  if (machineId !== undefined) {
    return { machines: { [machineId]: normalizeModelShorthand(parsed) } };
  }
  return normalizeSettingsPatch(parsed);
};

export class SettingsDocumentStore {
  readonly #loader = new JsonConfigLoader();
  readonly #writer = new AtomicConfigWriter();
  readonly #resolver = new ConfigResolver();

  public async resolveCurrent(
    ctx: CliContext,
    parsed: ParsedCliArgs,
    machineId: string | undefined,
  ): Promise<ResolvedConfigResult> {
    const globalFile = ctx.paths.settingsFile('global');
    const projectFile = ctx.paths.settingsFile('project');
    const globalSettings = await this.#readSettings(globalFile, 'global');
    const projectSettings = await this.#readSettings(projectFile, 'project');
    const discovered =
      machineId !== undefined ? await new MachineCatalog(ctx.paths).get(machineId) : undefined;
    const cliOverrides = mergeRecords(parseEnvOverrides(ctx.env), parseSetFlags(parsed.flags.sets));
    return this.#resolver.resolve({
      schema: resolvedConfigSchema,
      machineId,
      machineDefaults: discovered?.manifest?.defaults,
      globalSettings,
      globalSource: globalFile,
      projectSettings,
      projectSource: projectFile,
      cliOverrides: Object.keys(cliOverrides).length > 0 ? cliOverrides : undefined,
    });
  }

  public async applySetting(
    ctx: CliContext,
    scope: DiskScope,
    assignment: string,
    machineId: string | undefined,
  ): Promise<SettingWriteResult> {
    const file = ctx.paths.settingsFile(scope);
    const existing = (await this.#readSettings(file, scope)) ?? {};
    const patch = buildSettingsPatch(assignment, machineId);
    const next = parseSettingsFile(mergeRecords(existing, patch), { file, scope });
    await this.#writer.writeJson(file, next);
    const key = assignment.slice(0, assignment.indexOf('=')).trim();
    return { scope, file, key };
  }

  async #readSettings(file: string, scope: DiskScope): Promise<SettingsFile | undefined> {
    const raw = await this.#loader.readOptionalJson(file, scope);
    return raw !== undefined ? parseSettingsFile(raw, { file, scope }) : undefined;
  }
}
