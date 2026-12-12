import { z } from 'zod';

/** Host catalog restrictions. Omitted allowlists permit all registered entries; empty lists permit none. */
export const modelCatalogSchema = z.strictObject({
  providers: z.array(z.string().trim().min(1)).optional(),
  models: z
    .array(
      z
        .string()
        .trim()
        .regex(/^[^/\s]+\/\S.*$/, 'Expected provider/modelId'),
    )
    .optional(),
  disabled: z
    .array(
      z
        .string()
        .trim()
        .regex(/^[^/\s]+\/\S.*$/, 'Expected provider/modelId'),
    )
    .optional(),
});

/**
 * Fixed selection forbids primary-agent runtime changes, not explicit configuration or invocation input.
 * Nested model/classify/image calls may use other catalog-allowed models.
 */
export const modelSelectionSchema = z.enum(['selectable', 'fixed']);
export type ModelCatalogConfig = z.output<typeof modelCatalogSchema>;
export type ModelSelection = z.output<typeof modelSelectionSchema>;

const intersectAllowlist = (
  left: string[] | undefined,
  right: string[] | undefined,
): string[] | undefined =>
  left === undefined
    ? right
    : right === undefined
      ? left
      : left.filter((key) => right.includes(key));

/** Compose restrictions monotonically: allowlists intersect and denylists accumulate. */
export const intersectModelCatalogConfig = (
  first: ModelCatalogConfig | undefined,
  second: ModelCatalogConfig | undefined,
): ModelCatalogConfig | undefined => {
  if (!first) {
    return second;
  }
  if (!second) {
    return first;
  }
  const providers = intersectAllowlist(first.providers, second.providers);
  const models = intersectAllowlist(first.models, second.models);
  const disabled = [...new Set([...(first.disabled ?? []), ...(second.disabled ?? [])])];
  return {
    ...(providers !== undefined ? { providers } : {}),
    ...(models !== undefined ? { models } : {}),
    ...(disabled.length ? { disabled } : {}),
  };
};
