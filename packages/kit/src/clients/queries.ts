import type { ExposedQuery } from './client-query.ts';
import type { ActorSnapshot, ClientDefinition, PageRequest, Page } from '@zf/client';
import { MAX_QUERY_LIMIT } from '@zf/client';
import { z } from 'zod';
import { clientValue } from './immutable.ts';

type Queries<State, Data> = Readonly<Record<string, ExposedQuery<ActorSnapshot<State, Data>>>>;

const readPage = <Snapshot>(
  definition: ExposedQuery<Snapshot>,
  snapshot: Snapshot,
  page: PageRequest,
  args: unknown,
): Page<unknown> => {
  if ('readPage' in definition) {
    return definition.readPage(snapshot, { ...page, args });
  }
  z.strictObject({}).optional().parse(args);
  return definition.read(snapshot, page);
};

export const queryCapability = <State, Data>(
  definitions: Queries<State, Data> | undefined,
  read: (snapshot: unknown) => Omit<ActorSnapshot<State, Data>, 'version'>,
): Pick<ClientDefinition, 'query'> =>
  definitions
    ? {
        query: (snapshot, query) => {
          const definition = Object.hasOwn(definitions, query.name)
            ? definitions[query.name]
            : undefined;
          if (!definition) {
            throw new Error(`Undeclared client query: ${query.name}`);
          }
          const cursor = z.string().optional().parse(query.cursor);
          const maximum = z.number().int().min(1).max(MAX_QUERY_LIMIT).parse(definition.maxLimit);
          const limit = z.number().int().min(1).max(maximum).parse(query.limit);
          const page = readPage(
            definition,
            { ...read(snapshot), version: 0 },
            { limit, ...(cursor === undefined ? {} : { cursor }) },
            query.args,
          );
          if (page.items.length > limit) {
            throw new RangeError('Query returned more items than requested');
          }
          return clientValue(page);
        },
      }
    : {};

/** Capture named capabilities once and detach local query results just like hosted pages. */
export const clientQueries = <Definitions extends Record<string, ExposedQuery<never>>>(
  definitions: Definitions | undefined,
): Definitions =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(definitions ?? {}).map(([name, definition]) => [
        name,
        Object.freeze({
          maxLimit: definition.maxLimit,
          ...('readPage' in definition ? { readPage: definition.readPage } : {}),
          read: (snapshot: never, request: never) =>
            clientValue(definition.read(snapshot, request)),
        }),
      ]),
    ),
  ) as Definitions;
