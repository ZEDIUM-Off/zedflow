import { structuralActivity } from '../client/structure.ts';
import type { InspectionEvent, Subscription } from 'xstate';
import type { HostClientDefinition } from './options.ts';
import type { RunViews } from './views.ts';

/** Inspection is a transient, explicit projection; it never exposes trace payloads. */
export class RunInspection {
  readonly #structure: boolean;
  readonly #views: RunViews;
  readonly #runId: string;
  readonly #definition: HostClientDefinition | undefined;
  readonly #subscriptions: Subscription[] = [];

  public constructor(
    views: RunViews,
    runId: string,
    definition: HostClientDefinition | undefined,
    structure = false,
  ) {
    this.#structure = structure;
    this.#views = views;
    this.#runId = runId;
    this.#definition = definition;
  }

  public readonly inspectRun = (runId: string, event: InspectionEvent): void => {
    if (runId !== this.#runId) {
      return;
    }
    if (event.type === '@xstate.actor') {
      this.#views.emit(this.#runId, {
        type: 'activity',
        event: this.#structure
          ? structuralActivity(event)
          : { type: 'START', actorId: safeActorId(event.id) },
      });
      if (hasEmitted(event.actorRef)) {
        this.#subscriptions.push(event.actorRef.on('*', (emitted) => this.#emitted(emitted)));
      }
    } else if (event.type === '@xstate.transition') {
      this.#views.emit(this.#runId, {
        type: 'activity',
        event: this.#structure ? structuralActivity(event) : { type: 'transition' },
      });
    }
  };

  public disconnect(): void {
    for (const subscription of this.#subscriptions.splice(0)) {
      subscription.unsubscribe();
    }
  }

  #emitted(event: unknown): void {
    try {
      const projected = this.#definition?.emitted?.(event);
      if (projected !== undefined) {
        this.#views.emit(this.#runId, { type: 'emitted', event: projected });
      }
    } catch {
      // A projection or observer must not take ownership of the execution.
    }
  }
}

const safeActorId = (id: string): string => (/^[\w.:-]{1,128}$/.test(id) ? id : 'actor');

interface EmittingActor {
  readonly on: (type: '*', receive: (event: unknown) => void) => Subscription;
}

const hasEmitted = (actor: unknown): actor is EmittingActor =>
  typeof actor === 'object' && actor !== null && 'on' in actor && typeof actor.on === 'function';
