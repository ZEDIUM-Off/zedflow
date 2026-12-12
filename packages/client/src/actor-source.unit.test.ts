import { describe, expect, it } from 'vite-plus/test';
import { TranscriptActor, transcriptSource } from '../tests/support/transcript.ts';
import { directActorSource } from './actor-source.ts';

describe('directActorSource', () => {
  it('projects explicitly, supports object disposers, and preserves native check results', async () => {
    const actor = new TranscriptActor();
    const source = transcriptSource(actor);
    expect(source.getSnapshot()).toEqual({
      version: 0,
      state: 'open',
      status: 'active',
      data: { entries: [] },
    });
    const versions: number[] = [];
    const stop = source.subscribe((snapshot) => versions.push(snapshot.version));
    await source.send({ type: 'append', text: 'projected', category: 'note' });
    expect(versions).toEqual([0, 1]);
    expect(source.getSnapshot().data).not.toHaveProperty('privateIndex');
    stop();
    expect(actor.stateReaders).toBe(0);
    await source.send({ type: 'close' });
    expect(source.check?.({ type: 'close' })).toEqual({
      status: 'rejected',
      rejections: [{ source: 'transcript', reasons: [{ type: 'closed' }] }],
    });
  });

  it('supports function disposers and leaves absent capabilities absent', async () => {
    const actor = new TranscriptActor();
    const source = directActorSource(
      {
        getSnapshot: actor.getSnapshot,
        send: actor.send,
        subscribe: (receive) => actor.subscribe(receive).unsubscribe,
      },
      {
        snapshot: (native) => ({
          version: native.revision,
          state: 'ready',
          status: 'active',
          data: null,
        }),
      },
    );
    const stop = source.subscribe(() => {});
    expect(actor.stateReaders).toBe(1);
    stop();
    expect(actor.stateReaders).toBe(0);
    expect(source.check).toBeUndefined();
    expect(source.subscribeEmitted).toBeUndefined();
  });
});
