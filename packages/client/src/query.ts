import type { Readable } from './readable.ts';

/** Finite query request. Cursors are opaque to the client core. */
export interface PageRequest {
  readonly limit: number;
  readonly cursor?: string;
}

/** A bounded page, not an unbounded collection or an event log. */
export interface Page<Item> {
  readonly items: readonly Item[];
  readonly nextCursor?: string;
}

/** The snapshot version used for this page, useful when paging across changes. */
export interface QueryPage<Item> extends Page<Item> {
  readonly version: number;
}

/** Maximum allowed limit for any named query. Definitions may choose a smaller bound. */
export const MAX_QUERY_LIMIT = 1000;

/** A trusted local projection registered by name, never executable code sent remotely. */
export interface QueryDefinition<Snapshot, Input extends PageRequest, Item> {
  readonly maxLimit: number;
  readonly read: (snapshot: Snapshot, input: Input) => Page<Item>;
}

/** Preserves input and item inference when defining a named query. */
export const defineQuery = <Snapshot, Input extends PageRequest, Item>(
  definition: QueryDefinition<Snapshot, Input, Item>,
): QueryDefinition<Snapshot, NoInfer<Input>, Item> => {
  validateLimit(definition.maxLimit, MAX_QUERY_LIMIT);
  return definition;
};

/** Named read capability, with lazy shared observation of the same finite projection. */
export interface QueryClient<Input extends PageRequest, Item> {
  readonly get: (input: Input) => QueryPage<Item>;
  readonly watch: (input: Input) => Readable<QueryPage<Item>>;
}

/** Infers each named query's request and item types. */
export type QueryClients<Definitions> = {
  readonly [Name in keyof Definitions]: Definitions[Name] extends QueryDefinition<
    never,
    infer Input,
    infer Item
  >
    ? QueryClient<Input, Item>
    : never;
};

/** Binds registered definitions to the actor's explicit public snapshot projection. */
export const bindQueries = <
  Snapshot extends { readonly version: number },
  Definitions extends Record<string, QueryDefinition<Snapshot, never, unknown>>,
>(
  snapshot: Readable<Snapshot>,
  definitions: Definitions,
): QueryClients<Definitions> =>
  Object.fromEntries(
    Object.entries(definitions).map(([name, definition]) => [
      name,
      bindQuery(snapshot, definition),
    ]),
  ) as QueryClients<Definitions>;

const bindQuery = <Snapshot extends { readonly version: number }, Input extends PageRequest, Item>(
  snapshot: Readable<Snapshot>,
  definition: QueryDefinition<Snapshot, Input, Item>,
): QueryClient<Input, Item> => {
  validateLimit(definition.maxLimit, MAX_QUERY_LIMIT);
  const read = (value: Snapshot, input: Input): QueryPage<Item> => {
    validateLimit(input.limit, definition.maxLimit);
    const page = definition.read(value, input);
    if (page.items.length > input.limit) {
      throw new RangeError('Query returned more items than requested');
    }
    return { ...page, version: value.version };
  };
  return {
    get: (input) => read(snapshot.get(), input),
    watch: (input) => {
      validateLimit(input.limit, definition.maxLimit);
      return snapshot.select((value) => read(value, input));
    },
  };
};

const validateLimit = (limit: number, maximum: number): void => {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum) {
    throw new RangeError(`Query limit must be between 1 and ${maximum}`);
  }
};
