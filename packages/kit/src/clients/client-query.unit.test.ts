import { expect, expectTypeOf, test } from 'vite-plus/test';
import type { ActorSnapshot } from '@zf/client';
import { z } from 'zod';
import { defineClientQuery } from './client-query.ts';
import { defineActorClient } from './define.ts';

const native = z.object({ names: z.array(z.string()) });
type Directory = ActorSnapshot<string, { readonly names: readonly string[] }>;
const search = defineClientQuery({
  maxLimit: 5,
  args: z.strictObject({ prefix: z.string(), order: z.enum(['asc', 'desc']).default('asc') }),
  read: ({ data }: Directory, { args, limit }) => {
    const names = data.names.filter((name) => name.startsWith(args.prefix)).sort();
    return { items: (args.order === 'desc' ? names.reverse() : names).slice(0, limit) };
  },
});
const directory = defineActorClient({
  id: 'directory',
  version: 1,
  snapshot: native,
  state: () => 'open',
  status: () => 'active',
  project: ({ names }: z.output<typeof native>) => ({ names }),
  events: {},
  queries: { search },
});
const value = { names: ['beta', 'argon', 'alpha'] };
const client = directory.connect({
  getSnapshot: () => value,
  subscribe: () => () => {},
  send: () => {},
});
const query = { projectId: 'p', runId: 'r', name: 'search', limit: 1 };
test('direct and hosted named reads use the same validated arguments and limit', () => {
  const page = client.queries.search.get({ limit: 1, args: { prefix: 'a' } });
  expectTypeOf(page.items).toEqualTypeOf<readonly string[]>();
  expect(page.items).toEqual(['alpha']);
  const args = { prefix: 'a', order: 'desc' } as const;
  const result = directory.query?.(value, { ...query, args });
  expect(result?.items).toEqual(['argon']);
  expect(client.queries.search.watch({ limit: 1, args }).get().items).toEqual(result?.items);
  expect(() =>
    directory.query?.(value, { ...query, args: { prefix: '', private: true } }),
  ).toThrow();
  expect(() => directory.query?.(value, { ...query, args, limit: 6 })).toThrow();
  expect(() => directory.query?.(value, query)).toThrow();
});
