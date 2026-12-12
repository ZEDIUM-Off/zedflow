import { z } from 'zod';

export const id = z.string().min(1).max(1024);
export const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const record = z.record(z.string(), z.json());
export const event = record.and(z.object({ type: id }));
export const contract = z.strictObject({
  id,
  version: revision,
  events: record,
  queries: z.array(id).max(1000),
});
export const project = z.strictObject({ id, name: z.string().optional() });
export const machine = z.strictObject({
  id,
  name: z.string().optional(),
  description: z.string().optional(),
  graph: z
    .strictObject({
      initial: z.string().optional(),
      truncated: z.boolean(),
      states: z
        .array(
          z.strictObject({
            id: id,
            type: id,
            events: z.array(z.string()),
            invokes: z.array(z.string()),
          }),
        )
        .max(128),
      transitions: z.array(z.strictObject({ source: id, target: id, event: z.string() })).max(512),
    })
    .optional(),
  contract: contract.optional(),
});
export const status = z.enum(['running', 'waiting', 'done', 'error', 'stopped']);
export const run = z.strictObject({
  projectId: id,
  runId: id,
  machineId: id,
  status,
  live: z.boolean(),
  interactive: z.boolean(),
  parentRunId: id.optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export const view = run.extend({
  version: revision,
  state: z.json(),
  structure: z
    .strictObject({
      nodes: z.array(z.string()),
      tags: z.array(z.string()),
      children: z.array(z.string()),
      timerCount: revision.optional(),
      selfUsage: z
        .strictObject({
          inputTokens: revision,
          outputTokens: revision,
          totalTokens: revision,
          costUsd: z.number().nonnegative(),
        })
        .optional(),
    })
    .optional(),
  actorStatus: z.enum(['active', 'done', 'error', 'stopped']).optional(),
  data: record,
  events: z.array(id).max(1000),
  contract: contract.optional(),
});
export const check = z.union([
  z.strictObject({ status: z.enum(['accepted', 'unhandled', 'unknown']) }),
  z.strictObject({
    status: z.enum(['rejected', 'partial']),
    rejections: z.array(z.strictObject({ source: id, reasons: z.array(event).min(1) })).min(1),
  }),
]);
export const send = z.strictObject({
  status: z.enum(['applied', 'rejected', 'duplicate', 'full', 'ended', 'cancelled', 'failed']),
  persisted: z.boolean(),
  checkResult: check.optional(),
});
export const update = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('snapshot'), view }),
  z.strictObject({ type: z.literal('activity'), event }),
  z.strictObject({ type: z.literal('emitted'), event }),
  z.strictObject({ type: z.literal('gap'), dropped: revision.min(1) }),
]);
export const page = <T extends z.ZodType>(
  item: T,
): z.ZodType<{
  items: z.output<T>[];
  nextCursor?: string | undefined;
}> => z.strictObject({ items: z.array(item).max(1000), nextCursor: id.optional() });

/** Reject non-portable host values rather than silently dropping fields during serialization. */
export const assertPortable = (value: unknown, depth = 0): void => {
  if (depth > 64) {
    throw new Error('JSON nesting limit exceeded');
  }
  if (isPrimitive(value)) {
    return;
  }
  if (typeof value !== 'object') {
    throw new Error('Non-JSON value');
  }
  if (!Array.isArray(value) && !isJsonObject(value)) {
    throw new Error('Non-JSON object');
  }
  for (const child of Object.values(value)) {
    assertPortable(child, depth + 1);
  }
};

const isJsonObject = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const isPrimitive = (value: unknown): value is null | string | boolean | number =>
  value === null ||
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value));
