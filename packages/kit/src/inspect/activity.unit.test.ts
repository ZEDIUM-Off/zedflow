import { CredentialBarrier } from '@zf/ai';
import { describe, expect, test } from 'vite-plus/test';
import { createActor, setup, types } from 'xstate';
import { ActivityCorrelator } from './activity.ts';

describe('ActivityCorrelator', () => {
  test('enriches XState v6 inspection events and scrubs secrets into JSONL trace frames', () => {
    const credentials = new CredentialBarrier();
    credentials.seal('openai', 'sk-secret-token');

    const correlator = new ActivityCorrelator({
      runId: 'run-123',
      machineId: 'demo-machine',
      credentials,
      now: () => new Date('2026-01-01T00:00:00.000Z'),
    });

    const machine = setup({
      schemas: {
        events: { SUBMIT: types<{ note: string; apiKey: string }>() },
      },
    }).createMachine({
      id: 'demo-machine',
      initial: 'idle',
      states: {
        idle: { on: { SUBMIT: { target: 'done' } } },
        done: { type: 'final' },
      },
    });

    const actor = createActor(machine, { inspect: correlator.asInspector() });
    actor.start();
    actor.send({ type: 'SUBMIT', note: 'using sk-secret-token', apiKey: 'raw-key-value' });

    const records = correlator.records();
    expect(records.length).toBeGreaterThanOrEqual(2);
    expect(records.every((record) => record.runId === 'run-123')).toBe(true);
    expect(records.every((record) => record.machineId === 'demo-machine')).toBe(true);

    const jsonl = correlator.toJsonl();
    expect(jsonl).not.toContain('sk-secret-token');
    expect(jsonl).not.toContain('raw-key-value');
    expect(jsonl).toContain('[REDACTED]');

    const parsedLines = jsonl
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(parsedLines.length).toBe(records.length);
    expect(records.every((record) => record.type.startsWith('@xstate.'))).toBe(true);
    expect(records.every((record) => record.actorAddress.length > 0)).toBe(true);
  });
});
