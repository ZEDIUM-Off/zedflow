import type { DurableCheckpoint } from 'xstate/durable';

export interface HostedChildDescriptor {
  readonly childActorId: string;
  readonly childRunId: string;
  readonly address: string;
  readonly src: string;
  readonly incarnation: string;
  readonly syncSnapshot?: boolean;
  readonly invoked?: boolean;
  readonly registryKey?: string;
}

export type RemoteChildSnapshotEntry = Omit<
  HostedChildDescriptor,
  'childActorId' | 'childRunId'
> & { readonly remote: true };

export const rewriteHostedChildren = (
  checkpoint: DurableCheckpoint,
  hosted: ReadonlyMap<string, HostedChildDescriptor>,
): DurableCheckpoint => {
  const snapshot = checkpoint.snapshot;
  if (
    !('children' in snapshot) ||
    typeof snapshot.children !== 'object' ||
    snapshot.children === null
  ) {
    return checkpoint;
  }
  const children = { ...snapshot.children };
  for (const [id, descriptor] of hosted) {
    if (Object.hasOwn(children, id)) {
      const { childActorId: _actorId, childRunId: _runId, ...identity } = descriptor;
      Object.defineProperty(children, id, {
        value: { ...identity, remote: true },
        enumerable: true,
      });
    }
  }
  const rewritten = { ...snapshot, children };
  return { ...checkpoint, snapshot: rewritten };
};
