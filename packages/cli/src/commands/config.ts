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
  redactSensitive,
  type SettingsFile,
} from '@zf/config';
import { z } from 'zod';
import type { ParsedCliArgs } from '../args/parser.ts';
import { type CliContext, parseScopeOption } from './context.ts';

const SETTINGS_TOP_KEYS = new Set([
  'model',
  'thinking',
  'tools',
  'storage',
  'defaults',
  'machines',
]);

const resolvedConfigSchema = z.record(z.string(), z.unknown());

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeModelShorthand = (patch: Record<string, unknown>): Record<string, unknown> => {
  const rawModel = patch['model'];
  if (typeof rawModel !== 'string' || !rawModel.includes('/')) {
    return patch;
  }
  const slash = rawModel.indexOf('/');
  const provider = rawModel.slice(0, slash).trim();
  const id = rawModel.slice(slash + 1).trim();
  return { ...patch, model: { provider, id } };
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

const lookupKeyPath = (record: Record<string, unknown>, keyPath: string): unknown => {
  let cursor: unknown = record;
  for (const segment of keyPath.split('.').filter(Boolean)) {
    if (!isRecord(cursor) || !(segment in cursor)) {
      return undefined;
    }
    cursor = cursor[segment];
  }
  return cursor;
};

const formatInspectHuman = (
  value: unknown,
  provenance: Readonly<Record<string, ProvenanceEntry>>,
): string => {
  const keys = Object.keys(provenance).sort();
  if (keys.length === 0) {
    return 'No configuration values set.';
  }
  const safe = isRecord(value) ? value : {};
  return keys
    .map((key) => {
      const entry = provenance[key];
      const val = JSON.stringify(lookupKeyPath(safe, key));
      return `${key} = ${val} (${entry?.level ?? 'unknown'}: ${entry?.source ?? ''})`;
    })
    .join('\n');
};

export class ConfigCommand {
  readonly #loader = new JsonConfigLoader();
  readonly #writer = new AtomicConfigWriter();
  readonly #resolver = new ConfigResolver();

  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    if (action === 'inspect') {
      return this.#inspect(ctx, parsed);
    }
    if (action === 'get') {
      return this.#get(ctx, parsed);
    }
    if (action === 'set') {
      return this.#set(ctx, parsed);
    }
    ctx.presenter.error(
      'Usage: zf config <inspect|get <key>|set <key=value>> [--scope global|project]',
    );
    return 1;
  }

  async #resolveCurrent(
    ctx: CliContext,
    parsed: ParsedCliArgs,
  ): Promise<{
    readonly value: Record<string, unknown>;
    readonly provenance: Readonly<Record<string, ProvenanceEntry>>;
  }> {
    const globalFile = ctx.paths.settingsFile('global');
    const projectFile = ctx.paths.settingsFile('project');
    const globalSettings = await this.#readSettings(globalFile, 'global');
    const projectSettings = await this.#readSettings(projectFile, 'project');
    const envOverrides = parseEnvOverrides(ctx.env);
    const setOverrides = parseSetFlags(parsed.flags.sets);
    const cliOverrides = mergeRecords(envOverrides, setOverrides);
    return this.#resolver.resolve({
      schema: resolvedConfigSchema,
      globalSettings,
      globalSource: globalFile,
      projectSettings,
      projectSource: projectFile,
      cliOverrides: Object.keys(cliOverrides).length > 0 ? cliOverrides : undefined,
    });
  }

  async #readSettings(file: string, scope: DiskScope): Promise<SettingsFile | undefined> {
    const raw = await this.#loader.readOptionalJson(file, scope);
    return raw !== undefined ? parseSettingsFile(raw, { file, scope }) : undefined;
  }

  async #inspect(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const resolved = await this.#resolveCurrent(ctx, parsed);
    const safeValue = redactSensitive(resolved.value);
    ctx.presenter.data(
      { config: safeValue, provenance: resolved.provenance },
      formatInspectHuman(safeValue, resolved.provenance),
    );
    return 0;
  }

  async #get(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const key = parsed.subargs[1];
    if (key === undefined || key.length === 0) {
      ctx.presenter.error('Usage: zf config get <key>');
      return 1;
    }
    const resolved = await this.#resolveCurrent(ctx, parsed);
    const safe = redactSensitive(resolved.value);
    const value = isRecord(safe) ? lookupKeyPath(safe, key) : undefined;
    const origin = resolved.provenance[key];
    ctx.presenter.data(
      { key, value: value ?? null, ...(origin !== undefined ? { provenance: origin } : {}) },
      value === undefined ? `${key}: (unset)` : `${key} = ${JSON.stringify(value)}`,
    );
    return 0;
  }

  async #set(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const assignment = parsed.subargs[1];
    if (assignment === undefined || !assignment.includes('=')) {
      ctx.presenter.error('Usage: zf config set <key=value> [--scope global|project]');
      return 1;
    }
    const scope = parseScopeOption(parsed.flags.scope, 'project');
    const file = ctx.paths.settingsFile(scope);
    const existing = (await this.#readSettings(file, scope)) ?? {};
    const next = parseSettingsFile(
      mergeRecords(existing, normalizeSettingsPatch(parseSetFlags([assignment]))),
      { file, scope },
    );
    await this.#writer.writeJson(file, next);
    const key = assignment.slice(0, assignment.indexOf('=')).trim();
    ctx.presenter.data(
      { ok: true, scope, file, key },
      `Updated ${key} in ${scope} settings (${file})`,
    );
    return 0;
  }
}
