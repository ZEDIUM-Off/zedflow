import type { ActorSnapshot, ClientDefinition, PageRequest, QueryDefinition } from '@zf/client';
import { MAX_QUERY_LIMIT } from '@zf/client';
import { z } from 'zod';
import { clientValue } from './immutable.ts';

type Queries<State, Data> = Readonly<
  Record<string, QueryDefinition<ActorSnapshot<State, Data>, PageRequest, unknown>>
>;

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
          // Definitions currently declare only paging, not a schema for hosted arguments.
          z.object({}).strict().optional().parse(query.args);
          const cursor = z.string().optional().parse(query.cursor);
          const maximum = z.number().int().min(1).max(MAX_QUERY_LIMIT).parse(definition.maxLimit);
          const limit = z.number().int().min(1).max(maximum).parse(query.limit);
          const page = definition.read(
            { ...read(snapshot), version: 0 },
            { limit, ...(cursor !== undefined ? { cursor } : {}) },
          );
          if (page.items.length > limit) {
            throw new RangeError('Query returned more items than requested');
          }
          return clientValue(page);
        },
      }
    : {};

/** Capture named capabilities once and detach local query results just like hosted pages. */
export const clientQueries = <
  Definitions extends Record<string, QueryDefinition<never, PageRequest, unknown>>,
>(
  definitions: Definitions | undefined,
): Definitions =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(definitions ?? {}).map(([name, definition]) => [
        name,
        Object.freeze({
          maxLimit: definition.maxLimit,
          read: (snapshot: never, request: PageRequest) =>
            clientValue(definition.read(snapshot, request)),
        }),
      ]),
    ),
  ) as Definitions;
