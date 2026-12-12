import { describe, expect, expectTypeOf, it } from 'vite-plus/test';
import {
  createRunClient,
  createReadable,
  type MachineClient,
  type PageRequest,
  type RunStatus,
} from '../src/index.ts';
import {
  TranscriptActor,
  transcriptClient,
  type Entry,
  type TranscriptEvent,
} from './support/transcript.ts';

describe('custom transcript actor through the public client API', () => {
  it('shares readers, constructs typed commands, and watches paginated filtered queries', async () => {
    const actor = new TranscriptActor();
    const client = transcriptClient(actor);
    expect(actor.stateReaders).toBe(0);
    const versions: number[] = [];
    const counts: number[] = [];
    const page = client.queries.entries.watch({ limit: 1, category: 'result' });
    const stopSnapshot = client.snapshot.subscribe((value) => versions.push(value.version));
    const stopPage = page.subscribe((value) => counts.push(value.items.length));
    const stopCount = client.data.select((data) => data.entries.length).subscribe(() => {});
    expect(actor.stateReaders).toBe(1);
    const command = client.commands.append('first', 'result');
    expectTypeOf(command).toEqualTypeOf<TranscriptEvent>();
    expect(client.snapshot.get().version).toBe(0);
    await client.send(command);
    await client.send(client.commands.append('not selected'));
    await client.send(client.commands.append('second', 'result'));
    const first = client.queries.entries.get({ limit: 1, category: 'result' });
    expect(first).toMatchObject({ version: 3, items: [{ text: 'first' }], nextCursor: '1' });
    if (!first.nextCursor) {
      throw new Error('Expected another page');
    }
    const second = client.queries.entries.get({
      limit: 1,
      category: 'result',
      cursor: first.nextCursor,
    });
    expectTypeOf(second.items).toEqualTypeOf<readonly Entry[]>();
    expect(second.items.map((entry) => entry.text)).toEqual(['second']);
    expect(second.nextCursor).toBeUndefined();
    expect(versions).toEqual([0, 1, 2, 3]);
    expect(counts).toEqual([0, 1, 1, 1]);
    expect(client.check(client.commands.close())).toEqual({ status: 'accepted' });
    expect(client.snapshot.get()).not.toHaveProperty('privateIndex');
    expect(client.data.get()).not.toHaveProperty('privateIndex');
    stopSnapshot();
    stopPage();
    expect(actor.stateReaders).toBe(1);
    stopCount();
    stopCount();
    expect(actor.stateReaders).toBe(0);
  });

  it('isolates a slow reader, reports overflow, resyncs, and cleans up', async () => {
    const actor = new TranscriptActor();
    const client = transcriptClient(actor);
    const seen: string[] = [];
    const stop = client.emitted.on('entry', (event) => {
      expectTypeOf(event.entry).toEqualTypeOf<Entry>();
      seen.push(event.entry.text);
    });
    const slow = client.emitted.stream({ capacity: 2 });
    const waiting = slow.next();
    await client.send(client.commands.append('one'));
    expect((await waiting).value?.value.type).toBe('entry');
    for (const text of ['two', 'three', 'four', 'five']) {
      await client.send(client.commands.append(text));
    }
    expect(actor.eventReaders).toBe(1);
    expect(seen).toEqual(['one', 'two', 'three', 'four', 'five']);
    expect(await slow.next()).toMatchObject({
      value: { dropped: 2, value: { entry: { text: 'four' } } },
    });
    expect(await slow.next()).toMatchObject({
      value: { dropped: 0, value: { entry: { text: 'five' } } },
    });
    expect((await client.resync()).version).toBe(5);
    expect(client.data.get().entries).toHaveLength(5);
    expect(actor.stateReaders).toBe(0);
    const pending = slow.next();
    await slow.return?.();
    expect(await pending).toEqual({ done: true, value: undefined });
    stop();
    expect(actor.eventReaders).toBe(0);
  });

  it('keeps definition and run identity separate, with optional start capability', async () => {
    const actor = new TranscriptActor();
    const client = transcriptClient(actor);
    const runStatus = createReadable<RunStatus>(
      () => 'waiting',
      () => () => {},
    );
    const run = createRunClient(
      { id: 'run-1', machineId: 'transcript', status: runStatus },
      client,
    );
    const machine: MachineClient<undefined, typeof run> = {
      metadata: { id: 'transcript', name: 'Transcript' },
      runs: {
        get: (id) => Promise.resolve(id === run.id ? run : undefined),
        list: (_request: PageRequest) => Promise.resolve({ items: [run] }),
      },
    };
    expect(machine.start).toBeUndefined();
    expect(await machine.runs.get('run-1')).toBe(run);
    expect(run.actor).toBe(client);
    expect(run.state).toBe(client.state);
    await run.send(run.commands.close());
    expect(run.state.get()).toBe('closed');
    expect(run.status.get()).toBe('waiting');
    expect(run.actor.status.get()).toBe('done');
    expect(run.check(run.commands.close())).toMatchObject({ status: 'rejected' });
  });
});
