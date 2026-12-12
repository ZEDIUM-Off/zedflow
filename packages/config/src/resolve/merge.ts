import { parseWithSchema } from '../schema/errors.ts';
import { intersectModelCatalogConfig, modelCatalogSchema } from '../schema/model-policy.ts';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const hasListModifiers = (items: readonly string[]): boolean =>
  items.length > 0 && items.every((item) => item.startsWith('+') || item.startsWith('-'));

export const applyListModifiers = (
  base: readonly string[],
  modifiers: readonly string[],
): string[] => {
  const next = new Set(base);
  for (const item of modifiers) {
    if (item.startsWith('+')) {
      next.add(item.slice(1));
    } else if (item.startsWith('-')) {
      next.delete(item.slice(1));
    }
  }
  return [...next];
};

const mergeField = (current: unknown, incoming: unknown): unknown => {
  if (incoming === undefined) {
    return current;
  }
  if (isPlainObject(current) && isPlainObject(incoming)) {
    return mergeRecords(current, incoming);
  }
  if (isStringList(current) && isStringList(incoming) && hasListModifiers(incoming)) {
    return applyListModifiers(current, incoming);
  }
  return incoming;
};

export const mergeRecords = (
  base: Readonly<Record<string, unknown>>,
  override: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    merged[key] =
      key === 'modelCatalog' && value !== undefined
        ? intersectModelCatalogConfig(
            merged[key] === undefined
              ? undefined
              : parseWithSchema(modelCatalogSchema, merged[key]),
            parseWithSchema(modelCatalogSchema, value),
          )
        : key === 'modelSelection' && merged[key] === 'fixed'
          ? 'fixed'
          : mergeField(merged[key], value);
  }
  return merged;
};
