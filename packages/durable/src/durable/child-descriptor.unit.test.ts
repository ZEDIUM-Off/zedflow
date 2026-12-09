import { describe, expect, test } from 'vite-plus/test';
import { createMachine, setup } from 'xstate';
import { createDurable } from 'xstate/durable';
import {
  actorIncarnation,
  childRunId,
  describeHostedChild,
  machineLogic,
  snapshotChildren,
} from './child-descriptor.ts';
import { HostDurableAdapter } from './adapter.ts';

describe('hosted child identity', () => {
  test('uses the parent run and incarnation to derive a stable path-safe run id', () => {
    const child = createMachine({ id: 'child', initial: 'open', states: { open: {} } });
    const parent = setup({ actors: { child } }).createMachine({
      id: 'parent',
      initial: 'open',
      states: { open: { invoke: { id: 'a/b', src: 'child' } } },
    });
    const execution = createDurable(parent, new HostDurableAdapter({ runId: 'identity' }));
    const [snapshot] = execution.initialTransition();
    const actor = snapshotChildren(snapshot)[0];
    expect(actor).toBeDefined();
    if (actor === undefined) {
      throw new Error('Missing child');
    }
    expect(machineLogic(actor)).toBe(child);
    expect(childRunId('identity', actor, 1)).toMatch(/^child-[a-f0-9]{64}$/);
    expect(childRunId('identity', actor, 1)).toBe(childRunId('identity', actor, 1));
    expect(childRunId('other', actor, 1)).not.toBe(childRunId('identity', actor, 1));
    expect(describeHostedChild('identity', parent, actor, 1)).toMatchObject({
      src: 'child',
      incarnation: actorIncarnation(actor),
      childActorId: 'a/b',
    });
    expect(snapshotChildren(null)).toEqual([]);
  });
});
