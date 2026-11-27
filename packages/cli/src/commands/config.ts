import { type ProvenanceEntry, redactSensitive } from '@zf/config';
import type { ParsedCliArgs } from '../args/parser.ts';
import { SettingsDocumentStore } from './config-store.ts';
import { type CliContext, parseScopeOption } from './context.ts';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseMachineFlag = (raw: string | undefined): string | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error('Flag --machine must be non-empty');
  }
  return trimmed;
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
  readonly #store = new SettingsDocumentStore();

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
      'Usage: zf config <inspect|get <key>|set <key=value>> [--machine <id>] [--scope global|project]',
    );
    return 1;
  }

  async #inspect(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const machineId = parseMachineFlag(parsed.flags.machine);
    const resolved = await this.#store.resolveCurrent(ctx, parsed, machineId);
    const safeValue = redactSensitive(resolved.value);
    ctx.presenter.data(
      {
        ...(machineId !== undefined ? { machine: machineId } : {}),
        config: safeValue,
        provenance: resolved.provenance,
      },
      formatInspectHuman(safeValue, resolved.provenance),
    );
    return 0;
  }

  async #get(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const key = parsed.subargs[1];
    if (key === undefined || key.length === 0) {
      ctx.presenter.error('Usage: zf config get <key> [--machine <id>]');
      return 1;
    }
    const machineId = parseMachineFlag(parsed.flags.machine);
    const resolved = await this.#store.resolveCurrent(ctx, parsed, machineId);
    const safe = redactSensitive(resolved.value);
    const value = isRecord(safe) ? lookupKeyPath(safe, key) : undefined;
    const origin = resolved.provenance[key];
    ctx.presenter.data(
      {
        ...(machineId !== undefined ? { machine: machineId } : {}),
        key,
        value: value ?? null,
        ...(origin !== undefined ? { provenance: origin } : {}),
      },
      value === undefined ? `${key}: (unset)` : `${key} = ${JSON.stringify(value)}`,
    );
    return 0;
  }

  async #set(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const assignment = parsed.subargs[1];
    if (assignment === undefined || !assignment.includes('=')) {
      ctx.presenter.error(
        'Usage: zf config set <key=value> [--machine <id>] [--scope global|project]',
      );
      return 1;
    }
    const scope = parseScopeOption(parsed.flags.scope, 'project');
    const machineId = parseMachineFlag(parsed.flags.machine);
    const written = await this.#store.applySetting(ctx, scope, assignment, machineId);
    const target = machineId !== undefined ? ` for machine "${machineId}"` : '';
    ctx.presenter.data(
      { ok: true, ...written, ...(machineId !== undefined ? { machine: machineId } : {}) },
      `Updated ${written.key}${target} in ${written.scope} settings (${written.file})`,
    );
    return 0;
  }
}
