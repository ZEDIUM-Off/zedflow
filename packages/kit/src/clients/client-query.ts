import { defineQuery, type Page, type PageRequest, type QueryDefinition } from '@zf/client';
import type { z } from 'zod';

type WithArgs<Args> = PageRequest & { readonly args: Args };
interface Parameterized<Snapshot, Item> {
  readonly readPage: (
    snapshot: Snapshot,
    request: PageRequest & { readonly args?: unknown },
  ) => Page<Item>;
}

export type ExposedQuery<Snapshot> =
  | QueryDefinition<Snapshot, PageRequest, unknown>
  | (QueryDefinition<Snapshot, never, unknown> & Parameterized<Snapshot, unknown>);

/** Validate named arguments on both direct and hosted paths. Keep pagination outside the schema. */
export const defineClientQuery = <
  Snapshot,
  Schema extends z.ZodType<Record<string, unknown>>,
  Item,
>(options: {
  readonly maxLimit: number;
  readonly args: Schema;
  readonly read: (snapshot: Snapshot, request: WithArgs<z.output<Schema>>) => Page<Item>;
}): QueryDefinition<Snapshot, WithArgs<z.input<Schema>>, Item> & Parameterized<Snapshot, Item> => {
  const { args, read, maxLimit } = options;
  const readPage: Parameterized<Snapshot, Item>['readPage'] = (snapshot, request) =>
    read(snapshot, {
      limit: request.limit,
      ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
      args: args.parse(request.args ?? {}),
    });
  return Object.freeze({ ...defineQuery({ maxLimit, read: readPage }), readPage });
};
