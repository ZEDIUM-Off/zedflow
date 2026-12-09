import {
  type ActorSystemRuntime,
  type AnyActor,
  type AnyActorLogic,
  StateMachine,
  deliverEvent,
  stopActor,
} from 'xstate';
import type { DurableCheckpoint } from 'xstate/durable';
import { actorIncarnation, machineLogic, snapshotChildren } from './child-descriptor.ts';
import { actorInput, type HostedCheckpoint } from './child-inputs.ts';
import { ChildRunSession, type ChildRunExecutor } from './child-session.ts';
import { HostedChildRegistry } from './hosted-child-registry.ts';

export interface ChildMachineHostOptions {
  readonly runId: string;
  readonly waitForTimers: boolean;
  readonly logic: AnyActorLogic;
  readonly execute: ChildRunExecutor;
  readonly notify: (event: Parameters<ActorSystemRuntime['sendEvent']>[2]) => void;
}

export class ChildMachineHost {
  readonly #options: ChildMachineHostOptions;
  readonly #registry: HostedChildRegistry;
  readonly #sessions = new Map<string, ChildRunSession>();
  public dirty = false;

  public constructor(options: ChildMachineHostOptions) {
    this.#options = options;
    this.#registry = new HostedChildRegistry(options.runId, options.logic);
  }

  public get pending(): boolean {
    return [...this.#sessions.values()].some((session) => session.pending);
  }

  public prepare(snapshot: unknown, transitionIndex: number): void {
    this.#registry.prepare(snapshot, transitionIndex);
  }

  public checkpoint(checkpoint: DurableCheckpoint): HostedCheckpoint {
    return this.#registry.checkpoint(checkpoint);
  }

  public reattach(snapshot: unknown, checkpoint: HostedCheckpoint): void {
    const logic = this.#options.logic;
    if (!(logic instanceof StateMachine)) {
      return;
    }
    for (const actor of snapshotChildren(snapshot)) {
      const childLogic =
        typeof actor.src === 'string' ? logic.sources.actors[actor.src] : undefined;
      if (childLogic instanceof StateMachine && machineLogic(actor) === undefined) {
        const input = this.#registry.restore(actor, checkpoint);
        this.spawn(actor, input, childLogic);
      }
    }
  }

  public spawn(actor: AnyActor, input: unknown, logic = machineLogic(actor)): void {
    if (logic === undefined || this.#sessions.has(actorIncarnation(actor))) {
      return;
    }
    const descriptor = this.#registry.register(actor, input, 0);
    const session = new ChildRunSession(
      {
        descriptor,
        parentRunId: this.#options.runId,
        logic,
        input,
        waitForTimers: this.#options.waitForTimers,
        onSnapshot: () => undefined,
      },
      this.#options.execute,
      this.#options.notify,
    );
    this.#sessions.set(actorIncarnation(actor), session);
    this.dirty = true;
    session.start();
  }

  public readonly runtime: Partial<ActorSystemRuntime> = {
    spawnActor: (_source, actor) => {
      if (machineLogic(actor) === undefined) {
        return;
      }
      const input = actorInput(actor);
      this.spawn(actor, input);
    },
    startActor: (actor) => {
      if (machineLogic(actor) === undefined) {
        actor.start();
      }
    },
    stopActor: async (actor) => {
      const session = this.#sessions.get(actorIncarnation(actor));
      if (session === undefined) {
        stopActor(actor);
      } else {
        await session.stop();
        this.#sessions.delete(actorIncarnation(actor));
      }
      this.dirty = true;
    },
    sendEvent: (source, target, event) => {
      const session = this.#sessions.get(actorIncarnation(target));
      if (target._parent === undefined) {
        this.#options.notify(event);
      } else if (session === undefined) {
        deliverEvent(source, target, event);
      } else {
        session.send(event);
      }
      this.dirty = true;
    },
  };

  public async dispose(): Promise<void> {
    await Promise.all([...this.#sessions.values()].map((session) => session.dispose()));
    this.#sessions.clear();
  }
}
