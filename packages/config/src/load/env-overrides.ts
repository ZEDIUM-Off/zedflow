import { ConfigValidationError } from '../schema/errors.ts';

const literalValues: Readonly<Record<string, boolean | null>> = {
  true: true,
  false: false,
  null: null,
};

const isJsonLiteral = (text: string): boolean =>
  text.startsWith('{') || text.startsWith('[') || text.startsWith('"');

const parseScalar = (raw: string): unknown => {
  const trimmed = raw.trim();
  if (Object.hasOwn(literalValues, trimmed)) {
    return literalValues[trimmed];
  }
  if (isJsonLiteral(trimmed)) {
    return JSON.parse(trimmed);
  }
  const numeric = Number(trimmed);
  return trimmed.length > 0 && !Number.isNaN(numeric) ? numeric : raw;
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const assignPath = (
  target: Record<string, unknown>,
  segments: readonly string[],
  value: unknown,
): void => {
  let cursor = target;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index];
    if (segment === undefined) {
      continue;
    }
    const next = cursor[segment];
    cursor[segment] = isPlainRecord(next) ? next : {};
    cursor = cursor[segment] as Record<string, unknown>;
  }
  const leaf = segments[segments.length - 1];
  if (leaf !== undefined) {
    cursor[leaf] = value;
  }
};

const parseEntry = (
  entry: string,
): { readonly path: readonly string[]; readonly value: unknown } => {
  const eq = entry.indexOf('=');
  if (eq <= 0) {
    throw new ConfigValidationError([
      { path: entry, message: 'Expected key=value format', code: 'invalid_override', scope: 'cli' },
    ]);
  }
  const key = entry.slice(0, eq).trim();
  const rawValue = entry.slice(eq + 1);
  return { path: key.split('.').filter(Boolean), value: parseScalar(rawValue) };
};

export const parseSetFlags = (entries: readonly string[]): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const entry of entries) {
    const { path, value } = parseEntry(entry);
    assignPath(result, path, value);
  }
  return result;
};

export const parseEnvOverrides = (
  env: Readonly<Record<string, string | undefined>>,
  prefix = 'ZF_CONFIG_',
): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(env)) {
    if (!key.startsWith(prefix) || raw === undefined) {
      continue;
    }
    const segments = key
      .slice(prefix.length)
      .split('__')
      .map((part) => part.toLowerCase())
      .filter(Boolean);
    if (segments.length > 0) {
      assignPath(result, segments, parseScalar(raw));
    }
  }
  return result;
};
