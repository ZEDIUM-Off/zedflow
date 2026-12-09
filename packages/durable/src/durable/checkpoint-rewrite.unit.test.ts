import { describe, expect, test } from 'vite-plus/test';
import type { DurableCheckpoint } from 'xstate/durable';
import { rewriteHostedChildren } from './checkpoint-rewrite.ts';

describe('rewriteHostedChildren', () => {
  test('rewrites only hosted machines, preserving embedded async actors and the original checkpoint', () => {
    const asyncEntry = { src: 'async', snapshot: { status: 'active', input: 7 } };
    const snapshot = {
      status: 'active' as const,
      output: undefined,
      error: undefined,
      children: {
        machine: { src: 'child', snapshot: { status: 'active' } },
        async: asyncEntry,
      },
    };
    const checkpoint: DurableCheckpoint = { snapshot, nextTransitionIndex: 2, inbox: [] };
    const descriptor = {
      childActorId: 'machine',
      childRunId: 'child-1',
      src: 'child',
      address: 'parent/machine',
      incarnation: 'run:1',
      invoked: true,
      syncSnapshot: true,
      registryKey: 'worker',
    };
    const result = rewriteHostedChildren(checkpoint, new Map([['machine', descriptor]]));
    expect(result.snapshot).toMatchObject({
      children: {
        machine: { remote: true, src: 'child', incarnation: 'run:1' },
        async: asyncEntry,
      },
    });
    expect(snapshot.children.machine).not.toHaveProperty('remote');
    const children = (result.snapshot as typeof snapshot).children;
    expect(children.async).toBe(asyncEntry);
    expect(children.machine).not.toHaveProperty('snapshot');
    expect(children.machine).not.toHaveProperty('childRunId');
    expect(result.inbox).toBe(checkpoint.inbox);
  });

  test('leaves non-machine snapshots intact', () => {
    const checkpoint: DurableCheckpoint = {
      snapshot: { status: 'done', output: 1, error: undefined },
      nextTransitionIndex: 1,
      inbox: [],
    };
    expect(rewriteHostedChildren(checkpoint, new Map())).toBe(checkpoint);
  });
});
