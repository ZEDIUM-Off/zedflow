import { describe, expect, expectTypeOf, it } from 'vite-plus/test';
import {
  TranscriptActor,
  transcriptClient,
  transcriptSource,
  type TranscriptEvent,
} from '../tests/support/transcript.ts';
import { createActorClient } from './actor-client.ts';
import type { CheckResult } from './actor-source.ts';

describe('createActorClient', () => {
  it('infers events and commands without sending during construction', async () => {
    const actor = new TranscriptActor();
    const client = transcriptClient(actor);
    expectTypeOf(client.send).parameter(0).toEqualTypeOf<TranscriptEvent>();
    expectTypeOf(client.commands.append).parameter(0).toEqualTypeOf<string>();
    expectTypeOf(client.commands.append)
      .parameter(1)
      .toEqualTypeOf<'note' | 'result' | undefined>();
    expectTypeOf(client.state.get()).toEqualTypeOf<'open' | 'closed'>();
    const command = client.commands.close();
    expect(actor.getSnapshot().closed).toBe(false);
    await client.send(command);
    expect(client.snapshot.get().version).toBe(1);
    expect(actor.getSnapshot().closed).toBe(true);
    expect(actor.stateReaders).toBe(0);
  });

  it('provides unknown checks and an empty abortable stream when capabilities are absent', async () => {
    const actor = new TranscriptActor();
    const source = transcriptSource(actor);
    const client = createActorClient({
      source: { getSnapshot: source.getSnapshot, subscribe: source.subscribe, send: source.send },
      commands: {},
      queries: {},
    });
    expectTypeOf(client.emitted.on).parameter(0).toEqualTypeOf<never>();
    expect(client.check({ type: 'close' })).toEqual({ status: 'unknown' });
    const controller = new AbortController();
    const stream = client.emitted.stream({ signal: controller.signal });
    const waiting = stream.next();
    controller.abort();
    expect(await waiting).toEqual({ done: true, value: undefined });
    expect(actor.eventReaders).toBe(0);
  });

  it('passes accepted/rejected/partial/unhandled results and native reasons through unchanged', async () => {
    const actor = new TranscriptActor();
    const source = transcriptSource(actor);
    const outcomes: readonly CheckResult[] = [
      { status: 'accepted' },
      { status: 'unhandled' },
      { status: 'rejected', rejections: [{ source: 'left', reasons: [{ type: 'blocked' }] }] },
      { status: 'partial', rejections: [{ source: 'right', reasons: [{ type: 'blocked' }] }] },
    ];
    for (const result of outcomes) {
      const client = createActorClient({
        source: { ...source, check: () => result },
        commands: {},
        queries: {},
      });
      expect(client.check({ type: 'close' })).toBe(result);
      const asynchronous = createActorClient({
        source: { ...source, check: () => Promise.resolve(result) },
        commands: {},
        queries: {},
      });
      expect(await asynchronous.check({ type: 'close' })).toBe(result);
      expect(actor.getSnapshot().closed).toBe(false);
    }
  });
});
