import { describe, expect, test } from 'vite-plus/test';
import { createMachine, type AnyEventObject } from 'xstate';
import { ChildRunSession, CHILD_SETTLED_EVENT, childRunOptions } from './child-session.ts';

describe('ChildRunSession', () => {
  test('bridges snapshots, completion and settled wakeups using the parent incarnation', async () => {
    const events: AnyEventObject[] = [];
    const logic = createMachine({ id: 'child', initial: 'open', states: { open: {} } });
    const request = {
      descriptor: {
        childActorId: 'child',
        childRunId: 'child-run',
        address: 'parent/child',
        src: 'child',
        incarnation: 'parent:1',
        syncSnapshot: true,
      },
      logic,
      input: { seed: 1 },
      parentRunId: 'parent',
      waitForTimers: false,
      onSnapshot: () => undefined,
    };
    const session = new ChildRunSession(
      request,
      async (run) => {
        expect(childRunOptions(run)).toMatchObject({
          runId: 'child-run',
          parentRunId: 'parent',
          input: { seed: 1 },
          childActorId: 'child',
        });
        run.onSnapshot({ status: 'active', output: undefined, error: undefined });
        run.onSnapshot({ status: 'done', output: 9, error: undefined });
      },
      (event) => events.push(event),
    );
    session.start();
    await session.dispose();
    expect(events.map((event) => event.type)).toEqual([
      'xstate.snapshot.actor',
      'xstate.done.actor',
      CHILD_SETTLED_EVENT,
    ]);
    expect(events[1]).toMatchObject({ actorId: 'child', sessionId: 'parent:1', output: 9 });
  });
});
