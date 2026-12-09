import type { AnyActor, AnyActorLogic } from 'xstate';
import type { DurableCheckpoint } from 'xstate/durable';
import {
  actorIncarnation,
  describeHostedChild,
  machineLogic,
  snapshotChildren,
} from './child-descriptor.ts';
import { actorInput, checkpointChildInputs, type HostedCheckpoint } from './child-inputs.ts';
import { type HostedChildDescriptor, rewriteHostedChildren } from './checkpoint-rewrite.ts';

export class HostedChildRegistry {
  readonly #runId: string;
  readonly #logic: AnyActorLogic;
  readonly #descriptors = new Map<string, HostedChildDescriptor>();
  readonly #inputs = new Map<string, unknown>();

  public constructor(runId: string, logic: AnyActorLogic) {
    this.#runId = runId;
    this.#logic = logic;
  }

  public register(actor: AnyActor, input: unknown, transitionIndex: number): HostedChildDescriptor {
    const existing = this.#descriptors.get(actor.id);
    if (existing?.incarnation === actorIncarnation(actor)) {
      return existing;
    }
    const descriptor = describeHostedChild(this.#runId, this.#logic, actor, transitionIndex);
    this.#descriptors.set(actor.id, descriptor);
    this.#inputs.set(actor.id, input);
    return descriptor;
  }

  public prepare(snapshot: unknown, transitionIndex: number): void {
    const actors = snapshotChildren(snapshot);
    this.#prune(new Set(actors.map((actor) => actor.id)));
    for (const actor of actors) {
      if (machineLogic(actor) !== undefined) {
        this.register(actor, actorInput(actor), transitionIndex);
      }
    }
  }

  public checkpoint(checkpoint: DurableCheckpoint): HostedCheckpoint {
    return {
      ...rewriteHostedChildren(checkpoint, this.#descriptors),
      hostedChildren: checkpointChildInputs(this.#descriptors, this.#inputs),
    };
  }

  public restore(actor: AnyActor, checkpoint: HostedCheckpoint): unknown {
    const entry = checkpoint.hostedChildren?.[actor.id];
    if (entry === undefined || entry.src !== actor.src) {
      throw new Error(`Missing or invalid hosted child checkpoint entry for "${actor.id}"`);
    }
    const descriptor = describeHostedChild(this.#runId, this.#logic, actor, 0);
    this.#descriptors.set(actor.id, { ...descriptor, childRunId: entry.childRunId });
    this.#inputs.set(actor.id, entry.input);
    return entry.input;
  }

  #prune(ids: ReadonlySet<string>): void {
    for (const id of this.#descriptors.keys()) {
      if (!ids.has(id)) {
        this.#descriptors.delete(id);
        this.#inputs.delete(id);
      }
    }
  }
}
