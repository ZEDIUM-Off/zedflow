import { describe, expect, expectTypeOf, it } from 'vite-plus/test';
import { Cell } from '../tests/support/cell.ts';
import { TranscriptActor, transcriptClient } from '../tests/support/transcript.ts';
import { bindQueries, defineQuery, MAX_QUERY_LIMIT, type QueryPage } from './query.ts';
import { createReadable } from './readable.ts';

describe('named bounded queries', () => {
  it('infers named inputs and items and keeps watch lazy until observed', async () => {
    const actor = new TranscriptActor();
    const client = transcriptClient(actor);
    expectTypeOf(client.queries.entries.get).parameter(0).toEqualTypeOf<{
      readonly limit: number;
      readonly cursor?: string;
      readonly category?: 'note' | 'result';
    }>();
    const watched = client.queries.entries.watch({ limit: 1 });
    expect(watched.get().items).toEqual([]);
    expect(actor.stateReaders).toBe(0);
    const pages: QueryPage<unknown>[] = [];
    const stopA = watched.subscribe((page) => pages.push(page));
    const stopB = watched.subscribe(() => {});
    await client.send(client.commands.append('new'));
    expect(actor.stateReaders).toBe(1);
    expect(pages.map((page) => page.version)).toEqual([0, 1]);
    stopA();
    stopB();
    expect(actor.stateReaders).toBe(0);
  });

  it('enforces definition/request bounds and rejects oversized projection results', async () => {
    const cell = new Cell({ version: 0 });
    const value = createReadable(cell.get, cell.subscribe);
    const definition = defineQuery({
      maxLimit: 2,
      read: (_snapshot: { readonly version: number }, _input: { readonly limit: number }) => ({
        items: [1, 2],
      }),
    });
    const queries = bindQueries(value, { numbers: definition });
    for (const limit of [0, -1, 1.5, Infinity, 3]) {
      expect(() => queries.numbers.get({ limit })).toThrow(RangeError);
      expect(() => queries.numbers.watch({ limit })).toThrow(RangeError);
    }
    expect(() => queries.numbers.get({ limit: 1 })).toThrow('more items');
    expect(queries.numbers.get({ limit: 2 })).toEqual({ version: 0, items: [1, 2] });
    expect(() => defineQuery({ ...definition, maxLimit: MAX_QUERY_LIMIT + 1 })).toThrow(RangeError);
    expect(() => bindQueries(value, { invalid: { ...definition, maxLimit: 0 } })).toThrow(
      RangeError,
    );
    expect(cell.connections).toBe(0);
  });
});
