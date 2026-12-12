import { describe, expect, expectTypeOf, it } from 'vite-plus/test';
import { Cell } from '../tests/support/cell.ts';
import { TranscriptActor, transcriptClient } from '../tests/support/transcript.ts';
import { createRunClient, type MachineClient, type RunStatus } from './machine-client.ts';
import { createReadable } from './readable.ts';

describe('createRunClient', () => {
  it('composes the actor while keeping durable status independent', async () => {
    const actor = transcriptClient(new TranscriptActor());
    const hostStatus = new Cell<RunStatus>('running');
    const status = createReadable(hostStatus.get, hostStatus.subscribe);
    const run = createRunClient({ id: 'one', machineId: 'transcript', status }, actor);
    expectTypeOf(run.status.get()).toEqualTypeOf<RunStatus>();
    expect(run.actor).toBe(actor);
    expect(run.commands).toBe(actor.commands);
    expect(run.queries).toBe(actor.queries);
    expect(run.snapshot).toBe(actor.snapshot);
    expect(await run.resync()).toBe(actor.snapshot.get());
    hostStatus.set('waiting');
    expect(run.status.get()).toBe('waiting');
    expect(run.actor.status.get()).toBe('active');
    await actor.send(actor.commands.close());
    expect(run.actor.status.get()).toBe('done');
    expect(run.status.get()).toBe('waiting');
  });

  it('allows a definition to expose explicit typed start without carrying run state', async () => {
    const actor = transcriptClient(new TranscriptActor());
    const hostStatus = new Cell<RunStatus>('running');
    const run = createRunClient(
      {
        id: 'one',
        machineId: 'transcript',
        status: createReadable(hostStatus.get, hostStatus.subscribe),
      },
      actor,
    );
    const machine: MachineClient<{ readonly label: string }, typeof run> = {
      metadata: { id: 'transcript' },
      runs: { get: () => Promise.resolve(run), list: () => Promise.resolve({ items: [run] }) },
      start: async (input) => {
        await run.send(run.commands.append(input.label));
        return Promise.resolve(run);
      },
    };
    expect(await machine.start?.({ label: 'started' })).toBe(run);
    expect(run.data.get().entries[0]?.text).toBe('started');
    expect(machine).not.toHaveProperty('state');
    expect(machine).not.toHaveProperty('actor');
  });
});
