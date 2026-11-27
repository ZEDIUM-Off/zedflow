import { describe, expect, test } from 'vite-plus/test';
import { createAsyncLogic, createMachine, setup, types } from 'xstate';
import { MemoryCheckpointBackend, openMemoryBackend } from '../backends/memory-backend.ts';
import { DurableRunner } from './runner.ts';

describe('DurableRunner', () => {
  test('starts, parks in waiting state, processes send(), and completes durably', async () => {
    const machine = setup({
      schemas: {
        context: types<{ approvedBy: string }>(),
        events: {
          APPROVE: types<{ reviewer: string }>(),
        },
      },
    }).createMachine({
      id: 'approval',
      initial: 'pending',
      context: { approvedBy: '' },
      states: {
        pending: {
          on: {
            APPROVE: ({ event }) => ({
              target: 'approved',
              context: { approvedBy: event.reviewer },
            }),
          },
        },
        approved: { type: 'final' },
      },
    });

    const runner = new DurableRunner({ backend: new MemoryCheckpointBackend(), liveTimers: false });
    const started = await runner.start({ runId: 'apr-1', logic: machine });
    expect(started.status).toBe('waiting');
    expect(started.snapshot.value).toBe('pending');

    const completed = await runner.send('apr-1', machine, {
      type: 'APPROVE',
      reviewer: 'ada',
    });
    expect(completed.status).toBe('done');
    expect(completed.snapshot.context.approvedBy).toBe('ada');

    await expect(
      runner.send('apr-1', machine, { type: 'APPROVE', reviewer: 'bob' }),
    ).rejects.toThrow(/non-active/);
  });

  test('drives invoked createAsyncLogic actors through stepUntilSettled automatically', async () => {
    const compute = createAsyncLogic<number, { base: number }>({
      run: async ({ input }) => {
        await Promise.resolve();
        return input.base * 2;
      },
    });
    const machine = setup({
      actors: { compute },
      schemas: { context: types<{ result: number }>() },
    }).createMachine({
      id: 'asyncJob',
      initial: 'running',
      context: { result: 0 },
      states: {
        running: {
          invoke: {
            src: 'compute',
            input: { base: 21 },
            onDone: ({ event }) => ({
              target: 'complete',
              context: { result: event.output },
            }),
          },
        },
        complete: { type: 'final' },
      },
    });

    const runner = new DurableRunner({ backend: new MemoryCheckpointBackend(), liveTimers: false });
    const result = await runner.start({ runId: 'job-1', logic: machine });
    expect(result.status).toBe('done');
    expect(result.snapshot.context.result).toBe(42);
  });

  test('resumes due timers deterministically when clock advances past scheduledAt', async () => {
    const delayed = createMachine({
      id: 'delayedJob',
      initial: 'waiting',
      states: {
        waiting: { after: { 50: { target: 'timedOut' } } },
        timedOut: { type: 'final' },
      },
    });
    const backend = new MemoryCheckpointBackend();
    let clock = 5000;
    const runner = new DurableRunner({ backend, now: () => clock, liveTimers: false });

    const started = await runner.start({ runId: 'timer-1', logic: delayed });
    expect(started.status).toBe('waiting');
    expect(started.snapshot.value).toBe('waiting');

    clock = 5060;
    const resumed = await runner.resume('timer-1', delayed);
    expect(resumed.status).toBe('done');
    expect(resumed.snapshot.value).toBe('timedOut');
  });

  test('supports DurableRunner.open() and deduplicates start() and send() by requestId', async () => {
    const counter = createMachine({
      id: 'reqCounter',
      initial: 'open',
      context: { count: 0 },
      states: {
        open: {
          on: {
            INC: ({ context }) => ({ target: 'open', context: { count: context.count + 1 } }),
            CLOSE: { target: 'closed' },
          },
        },
        closed: { type: 'final' },
      },
    });
    const runner = await DurableRunner.open(openMemoryBackend(), { liveTimers: false });

    const firstStart = await runner.start({ logic: counter, requestId: 'start-req-1' });
    const dupStart = await runner.start({ logic: counter, requestId: 'start-req-1' });
    expect(dupStart.runId).toBe(firstStart.runId);
    expect(await runner.backend.list()).toEqual([firstStart.runId]);

    const firstInc = await runner.send(
      firstStart.runId,
      counter,
      { type: 'INC' },
      { requestId: 'inc-1' },
    );
    const dupInc = await runner.send(
      firstStart.runId,
      counter,
      { type: 'INC' },
      { requestId: 'inc-1' },
    );
    expect(firstInc.snapshot.context.count).toBe(1);
    expect(dupInc.snapshot.context.count).toBe(1);

    const closed = await runner.send(
      firstStart.runId,
      counter,
      { type: 'CLOSE' },
      { requestId: 'close-1' },
    );
    const dupClosed = await runner.send(
      firstStart.runId,
      counter,
      { type: 'CLOSE' },
      { requestId: 'close-1' },
    );
    expect(closed.status).toBe('done');
    expect(dupClosed.status).toBe('done');
  });
});
