import { describe, expect, test } from 'vite-plus/test';
import { createMachine, setup } from 'xstate';
import { createDurable } from 'xstate/durable';
import { HostDurableAdapter } from './adapter.ts';
import { HostedChildRegistry } from './hosted-child-registry.ts';
import { snapshotChildren } from './child-descriptor.ts';

describe('HostedChildRegistry', () => {
  test('retains the recorded run id on restore, distinguishes generations, and prunes inactive entries', () => {
    const child = createMachine({ id: 'child', initial: 'open', states: { open: {} } });
    const parent = setup({ actors: { child } }).createMachine({
      id: 'parent',
      initial: 'open',
      states: { open: { invoke: { id: 'child', src: 'child' } } },
    });
    const durable = createDurable(parent, new HostDurableAdapter({ runId: 'registry' }));
    const [snapshot] = durable.initialTransition();
    const actor = snapshotChildren(snapshot)[0];
    if (actor === undefined) {
      throw new Error('Missing child');
    }
    const registry = new HostedChildRegistry('registry', parent);
    registry.prepare(snapshot, 1);
    const checkpoint = registry.checkpoint(durable.checkpoint(snapshot, { embedChildren: true }));
    const restored = new HostedChildRegistry('registry', parent);
    expect(restored.restore(actor, checkpoint)).toBeUndefined();
    expect(restored.register(actor, undefined, 5).childRunId).toBe(
      checkpoint.hostedChildren?.['child']?.childRunId,
    );
    const next = new HostedChildRegistry('registry', parent).register(actor, undefined, 5);
    expect(next.childRunId).not.toBe(checkpoint.hostedChildren?.['child']?.childRunId);
    registry.prepare({ children: {} }, 2);
    expect(registry.checkpoint(checkpoint).hostedChildren).toEqual({});
    expect(() => restored.restore(actor, durable.checkpoint(snapshot))).toThrow(
      /hosted child checkpoint/,
    );
  });
});
