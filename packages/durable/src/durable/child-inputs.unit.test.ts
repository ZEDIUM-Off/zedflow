import { describe, expect, test } from 'vite-plus/test';
import { setup, types } from 'xstate';
import { createDurable } from 'xstate/durable';
import { actorInput, checkpointChildInputs } from './child-inputs.ts';
import { snapshotChildren } from './child-descriptor.ts';
import { HostDurableAdapter } from './adapter.ts';

describe('hosted child checkpoint inputs', () => {
  test('retains the input needed if the parent commits before the child starts', () => {
    const child = setup({ schemas: { input: types<{ seed: number }>() } }).createMachine({
      id: 'child',
      initial: 'open',
      states: { open: {} },
    });
    const parent = setup({ actors: { child } }).createMachine({
      id: 'parent',
      initial: 'open',
      states: { open: { invoke: { id: 'child', src: 'child', input: { seed: 9 } } } },
    });
    const [snapshot] = createDurable(
      parent,
      new HostDurableAdapter({ runId: 'inputs' }),
    ).initialTransition();
    const actor = snapshotChildren(snapshot)[0];
    if (actor === undefined) {
      throw new Error('Missing child');
    }
    expect(actorInput(actor)).toEqual({ seed: 9 });
    const descriptors = new Map([
      [
        'child',
        {
          childActorId: 'child',
          childRunId: 'child-run',
          src: 'child',
          incarnation: 'inputs:1',
          address: 'parent/child',
        },
      ],
    ]);
    expect(checkpointChildInputs(descriptors, new Map([['child', actorInput(actor)]]))).toEqual({
      child: { childRunId: 'child-run', src: 'child', input: { seed: 9 } },
    });
    expect(checkpointChildInputs(new Map(), new Map())).toEqual({});
  });
});
