import { describe, expect, test } from 'vite-plus/test';
import type { AnyActor } from 'xstate';
import {
  DurableEffectInterruptedError,
  computeEffectKey,
  makeFreshEntry,
  patchEntry,
  stableStringify,
  subscribeToolOutput,
  toErrorMessage,
} from './effect-policy.ts';

const fakeActor = (address: string, input?: unknown): AnyActor =>
  ({
    address,
    getSnapshot: () => ({ status: 'active', input }),
  }) as unknown as AnyActor;

describe('effect-policy', () => {
  test('computeEffectKey is deterministic across object key order and differs by input or address', () => {
    const a1 = fakeActor('wf/tool:0', { b: 2, a: 1, nested: { y: true, x: false } });
    const a2 = fakeActor('wf/tool:0', { nested: { x: false, y: true }, a: 1, b: 2 });
    const diffInput = fakeActor('wf/tool:0', { a: 1, b: 3 });
    const diffAddr = fakeActor('wf/tool:1', { a: 1, b: 2 });
    const noInput = fakeActor('wf/tool:0');

    expect(computeEffectKey(1, a1)).toBe(computeEffectKey(1, a2));
    expect(computeEffectKey(1, a1)).toMatch(/^logic:1:wf\/tool:0:[0-9a-f]{12}$/);
    expect(computeEffectKey(1, a1)).not.toBe(computeEffectKey(1, diffInput));
    expect(computeEffectKey(1, a1)).not.toBe(computeEffectKey(1, diffAddr));
    expect(computeEffectKey(1, a1)).not.toBe(computeEffectKey(2, a1));
    expect(computeEffectKey(3, noInput)).toBe('logic:3:wf/tool:0:none');
    expect(stableStringify([1, { b: 2, a: 1 }])).toBe('[1,{"a":1,"b":2}]');
  });

  test('DurableEffectInterruptedError preserves reason, effectKey, attempts, and partialOutput', () => {
    const interrupted = new DurableEffectInterruptedError({
      reason: 'interrupted',
      effectKey: 'logic:1:wf/bash:0:abc',
      attempts: 1,
      partialOutput: 'line 1\n',
    });
    expect(interrupted).toBeInstanceOf(Error);
    expect(interrupted.name).toBe('DurableEffectInterruptedError');
    expect(interrupted.reason).toBe('interrupted');
    expect(interrupted.partialOutput).toBe('line 1\n');
    expect(interrupted.message).toContain('was interrupted before committing');

    const limited = new DurableEffectInterruptedError({
      reason: 'restart_limit',
      effectKey: 'logic:1:wf/read:0:def',
      attempts: 5,
      partialOutput: '',
    });
    expect(limited.reason).toBe('restart_limit');
    expect(limited.attempts).toBe(5);
    expect(limited.message).toContain('exceeded restart limit after 5 attempt(s)');
  });

  test('subscribeToolOutput captures string chunks, ignores non-strings, and unsubscribes', () => {
    const handlers = new Set<(event: unknown) => void>();
    const actor = {
      address: 'wf/cmd:0',
      on: (_type: string, handler: (event: unknown) => void) => {
        handlers.add(handler);
        return {
          unsubscribe: () => {
            handlers.delete(handler);
          },
        };
      },
    } as unknown as AnyActor;

    const chunks: string[] = [];
    const unsubscribe = subscribeToolOutput(actor, (chunk) => chunks.push(chunk));
    for (const fn of handlers) {
      fn({ type: 'tool.output', chunk: 'hello ' });
      fn({ type: 'tool.output', chunk: '' });
      fn({ type: 'tool.output', chunk: 42 });
      fn({ type: 'tool.output', chunk: 'world' });
    }
    unsubscribe();
    expect(handlers.size).toBe(0);
    expect(chunks).toEqual(['hello ', 'world']);

    const plainUnsub = subscribeToolOutput({ address: 'plain' } as unknown as AnyActor, () => {
      chunks.push('never');
    });
    plainUnsub();
    expect(chunks).toEqual(['hello ', 'world']);
  });

  test('formats errors and constructs fresh/patched journal entries', () => {
    const now = () => 1_700_000_000_000;
    const entry = makeFreshEntry('k1', 'safe', now);
    expect(entry).toEqual({
      key: 'k1',
      status: 'in_flight',
      recordedPolicy: 'safe',
      attempts: 1,
      partialOutput: '',
      updatedAt: new Date(1_700_000_000_000).toISOString(),
    });
    const patched = patchEntry(entry, { status: 'committed', output: 99 }, () => 1_700_000_001_000);
    expect(patched.status).toBe('committed');
    expect(patched.output).toBe(99);
    expect(toErrorMessage(new Error('boom'))).toBe('boom');
    expect(toErrorMessage('plain')).toBe('plain');
  });
});
