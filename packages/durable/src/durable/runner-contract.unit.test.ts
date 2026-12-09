import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { MemoryCheckpointBackend } from '../backends/memory-backend.ts';
import { JsonlTraceSink } from '../trace/jsonl-sink.ts';
import type { StartRunOptions } from './runner-contract.ts';
import { DurableRunner } from './runner.ts';

describe('durable runner public contracts', () => {
  test('returns native rejection metadata, leaves checkpoints unchanged, and traces the rejected send', async () => {
    const backend = new MemoryCheckpointBackend();
    const runner = new DurableRunner({ backend });
    const machine = createMachine({
      id: 'contract',
      initial: 'open',
      states: { open: { on: { DENY: ({ reject }) => reject([{ type: 'blocked' }]) } } },
    });
    const options: StartRunOptions<typeof machine> = {
      runId: 'contract',
      logic: machine,
      parentRunId: 'root',
      childActorId: 'child',
    };
    await runner.start(options);
    const before = await backend.load('contract');
    const traceSink = new JsonlTraceSink({ runId: 'contract' });
    const result = await runner.send(
      'contract',
      machine,
      { type: 'DENY' },
      { traceSink, requestId: 'denied' },
    );
    expect(result.checkResult).toMatchObject({
      status: 'rejected',
      rejections: [{ reasons: [{ type: 'blocked' }] }],
    });
    expect(await backend.load('contract')).toEqual(before);
    expect(await backend.loadRequest('send:contract:denied')).toBeUndefined();
    expect(
      (await traceSink.readAll()).some(
        (record) => record.type === '@xstate.deadLetter' && record.eventType === 'DENY',
      ),
    ).toBe(true);
    expect(await runner.index.get('contract')).toMatchObject({
      parentRunId: 'root',
      childActorId: 'child',
    });
  });

  test('returns partial rejection metadata while applying accepted parallel transitions', async () => {
    const machine = createMachine({
      id: 'partial',
      type: 'parallel',
      context: { accepted: 0 },
      states: {
        blocked: { on: { STEP: ({ reject }) => reject([{ type: 'blocked' }]) } },
        allowed: {
          on: { STEP: ({ context }) => ({ context: { accepted: context.accepted + 1 } }) },
        },
      },
    });
    const runner = new DurableRunner({ backend: new MemoryCheckpointBackend() });
    await runner.start({ runId: 'partial', logic: machine });
    const result = await runner.send('partial', machine, { type: 'STEP' });
    expect(result.checkResult?.status).toBe('partial');
    expect(result.snapshot.context.accepted).toBe(1);
  });
});
