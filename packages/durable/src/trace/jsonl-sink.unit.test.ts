import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { type InspectionEvent, createActor, createMachine } from 'xstate';
import { JsonlTraceSink, sanitizeInspectionEvent } from './jsonl-sink.ts';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp(join('.artifacts', 'zf-storage-trace-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('JsonlTraceSink', () => {
  test('sanitizes circular references and redacts sensitive fields', () => {
    const circular: Record<string, unknown> = {
      apiKey: 'sk-super-secret',
      nested: { password: 'p@ss', safe: 'ok' },
    };
    circular['self'] = circular;

    const fakeEvent = {
      type: '@xstate.transition',
      rootId: 'root-1',
      actorRef: {
        address: 'wf',
        send: () => undefined,
        getSnapshot: () => ({ status: 'active', output: undefined, error: undefined }),
      },
      eventType: 'SUBMIT',
      event: { type: 'SUBMIT', payload: circular },
      sourceRef: undefined,
      targetRef: undefined,
      snapshot: { status: 'active', output: undefined, error: undefined },
      microsteps: [],
      actions: [],
      sent: [],
    } as unknown as InspectionEvent;

    const cleaned = sanitizeInspectionEvent(fakeEvent) as Record<string, unknown>;
    const serialized = JSON.stringify(cleaned);
    expect(serialized).not.toContain('sk-super-secret');
    expect(serialized).not.toContain('p@ss');
    expect(serialized).toContain('[REDACTED]');
    expect(serialized).toContain('[Circular]');
    expect(serialized).toContain('"@actor":"wf"');
  });

  test('appends JSONL lines to disk and reads them back after flush', async () => {
    const dir = await makeTempDir();
    const traceFile = join(dir, 'run-trace', 'trace.jsonl');
    const sink = new JsonlTraceSink({
      runId: 'run-trace',
      filePath: traceFile,
      now: () => 1_700_000_000_000,
    });

    const machine = createMachine({
      id: 'traceMachine',
      initial: 'idle',
      context: { token: 'secret-token-value' },
      states: {
        idle: { on: { GO: { target: 'done' } } },
        done: { type: 'final' },
      },
    });
    const actor = createActor(machine, { inspect: sink.inspect });
    actor.start();
    actor.send({ type: 'GO' });

    await sink.flush();
    const raw = await readFile(traceFile, 'utf8');
    expect(raw).not.toContain('secret-token-value');
    expect(raw).toContain('[REDACTED]');

    const records = await sink.readAll();
    expect(records.length).toBeGreaterThanOrEqual(2);
    expect(records.every((item) => item.runId === 'run-trace')).toBe(true);
    expect(
      records.some((item) => item.type === '@xstate.transition' && item.eventType === 'GO'),
    ).toBe(true);
  });

  test('buffers trace records in memory when no filePath is configured', async () => {
    const sink = new JsonlTraceSink({ runId: 'ephemeral-run', now: () => 1_700_000_000_000 });
    const machine = createMachine({
      id: 'ephemeralMachine',
      initial: 'start',
      states: { start: { type: 'final' } },
    });
    createActor(machine, { inspect: sink.inspect }).start();

    await sink.flush();
    const records = await sink.readAll();
    expect(records.length).toBeGreaterThan(0);
    expect(records[0]?.runId).toBe('ephemeral-run');
  });

  test('records redacted @xstate.deadLetter entries via recordDeadLetter', async () => {
    const sink = new JsonlTraceSink({ runId: 'dl-run', now: () => 1_700_000_000_000 });
    sink.recordDeadLetter({
      sourceAddress: 'wf',
      targetId: 'missingChild',
      event: { type: 'SECRET_PING', apiKey: 'sk-deadletter-secret' },
      reason: 'missingTarget',
    });
    const records = await sink.readAll();
    expect(records).toHaveLength(1);
    expect(records[0]?.type).toBe('@xstate.deadLetter');
    expect(records[0]?.actorAddress).toBe('missingChild');
    expect(records[0]?.eventType).toBe('SECRET_PING');
    const serialized = JSON.stringify(records[0]?.payload);
    expect(serialized).not.toContain('sk-deadletter-secret');
    expect(serialized).toContain('[REDACTED]');
  });

  test('coalesces synchronous records into a single batched write per microtask', async () => {
    const chunks: string[] = [];
    const sink = new JsonlTraceSink({
      runId: 'batch-run',
      filePath: '/virtual/trace.jsonl',
      now: () => 1_700_000_000_000,
      append: async (_path, chunk) => {
        chunks.push(chunk);
      },
    });

    for (let i = 0; i < 5; i += 1) {
      sink.recordDeadLetter({
        sourceAddress: 'wf',
        targetId: `child-${String(i)}`,
        event: { type: `EVT_${String(i)}` },
        reason: 'missingTarget',
      });
    }

    await sink.flush();
    expect(chunks).toHaveLength(1);
    const lines = chunks[0]?.trim().split('\n') ?? [];
    expect(lines).toHaveLength(5);
  });

  test('propagates write errors on flush and clears error state afterwards', async () => {
    const dir = await makeTempDir();
    const sink = new JsonlTraceSink({
      runId: 'err-run',
      filePath: dir,
      now: () => 1_700_000_000_000,
    });
    sink.recordDeadLetter({
      sourceAddress: 'wf',
      targetId: 'child',
      event: { type: 'FAIL_WRITE' },
      reason: 'missingTarget',
    });

    await expect(sink.flush()).rejects.toThrow();
    await expect(sink.flush()).resolves.toBeUndefined();
  });

  test('truncates oversized strings and bounds oversized payloads with [Truncated]', async () => {
    const sink = new JsonlTraceSink({
      runId: 'bound-run',
      now: () => 1_700_000_000_000,
      maxStringLength: 32,
      maxPayloadBytes: 256,
    });

    sink.recordDeadLetter({
      sourceAddress: 'wf',
      targetId: 'child',
      event: { type: 'BIG_STRING', text: 'x'.repeat(200) },
      reason: 'missingTarget',
    });

    const wideObject: Record<string, string> = {};
    for (let i = 0; i < 40; i += 1) {
      wideObject[`field_${String(i)}`] = 'abcdefghij';
    }
    sink.recordDeadLetter({
      sourceAddress: 'wf',
      targetId: 'child',
      event: { type: 'BIG_OBJECT', data: wideObject },
      reason: 'missingTarget',
    });

    const records = await sink.readAll();
    expect(records).toHaveLength(2);

    const firstPayload = JSON.stringify(records[0]?.payload);
    expect(firstPayload).toContain('[Truncated]');
    expect(firstPayload).not.toContain('x'.repeat(60));

    const secondPayload = records[1]?.payload as Record<string, unknown>;
    expect(secondPayload['truncated']).toBe(true);
    expect(typeof secondPayload['originalBytes']).toBe('number');
    expect(String(secondPayload['preview'])).toContain('[Truncated]');
  });
});
