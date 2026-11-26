import type {
  ActorSystemRuntime,
  AnyActor,
  AnyActorLogic,
  AnyEventObject,
  CustomExecutableEffect,
  TimerKey,
} from 'xstate';
import type {
  DurableEffectMetadata,
  DurableExecutionAdapter,
  DurableWaitMetadata,
} from 'xstate/durable';
import { assertValidRunId } from '../backends/layout.ts';
import { EventQueue } from './event-queue.ts';
import { DurableTimerScheduler, toTimerEvent } from './timers.ts';

export interface HostDurableAdapterOptions {
  readonly runId: string;
  readonly now?: () => number;
  readonly liveTimers?: boolean;
  readonly transitionIndex?: number;
  readonly signal?: AbortSignal;
}

export class HostDurableAdapter<
  TLogic extends AnyActorLogic = AnyActorLogic,
> implements DurableExecutionAdapter<TLogic> {
  public readonly executionId: string;
  public readonly transitionIndex?: number;
  public readonly events: EventQueue;
  public readonly timers: DurableTimerScheduler;
  readonly #now: () => number;
  readonly #memoizedActions = new Map<string, Promise<void>>();
  readonly #inFlightLogic = new Set<Promise<unknown>>();
  public readonly inFlightLogic: ReadonlySet<Promise<unknown>> = this.#inFlightLogic;

  public constructor(options: HostDurableAdapterOptions) {
    this.executionId = assertValidRunId(options.runId);
    if (options.transitionIndex !== undefined) {
      this.transitionIndex = options.transitionIndex;
    }
    this.#now = options.now ?? Date.now;
    this.events = new EventQueue(options.signal);
    this.timers = new DurableTimerScheduler({
      now: this.#now,
      live: options.liveTimers ?? true,
      onFire: (record) => {
        this.pushEvent(toTimerEvent(record.timer));
      },
    });
    if (options.signal?.aborted) {
      this.timers.dispose();
    } else if (options.signal !== undefined) {
      options.signal.addEventListener(
        'abort',
        () => {
          this.timers.dispose();
        },
        { once: true },
      );
    }
  }

  public now(): number {
    return this.#now();
  }

  public enqueueRootEvent(_source: AnyActor | undefined, event: AnyEventObject): void {
    this.pushEvent(event);
  }

  public pushEvent(event: AnyEventObject): void {
    this.events.push(event);
  }

  public waitForEvent(_metadata: DurableWaitMetadata): Promise<AnyEventObject> {
    this.timers.advanceTo(this.#now());
    return this.events.take();
  }

  public scheduleTimer(source: AnyActor, timer: TimerKey, delay: number): void {
    this.timers.schedule(source.address, timer, delay);
  }

  public cancelTimer(source: AnyActor, timer: TimerKey): void {
    this.timers.cancel(source.address, timer);
  }

  public cancelAllTimers(source: AnyActor): void {
    this.timers.cancelAll(source.address);
  }

  public executeAction(
    action: CustomExecutableEffect,
    metadata: DurableEffectMetadata,
    runtime: Partial<ActorSystemRuntime>,
  ): Promise<void> {
    const existing = this.#memoizedActions.get(metadata.id);
    if (existing !== undefined) {
      return existing;
    }
    const execution = Promise.resolve()
      .then(() => action.exec(runtime))
      .then(() => undefined)
      .catch((error: unknown) => {
        this.#memoizedActions.delete(metadata.id);
        throw error;
      });
    this.#memoizedActions.set(metadata.id, execution);
    return execution;
  }

  public runLogic(_actor: AnyActor, exec: () => PromiseLike<unknown>): PromiseLike<unknown> {
    const promise = Promise.resolve(exec());
    this.#inFlightLogic.add(promise);
    void promise
      .then(
        () => undefined,
        () => undefined,
      )
      .then(() => {
        this.#inFlightLogic.delete(promise);
      });
    return promise;
  }

  public abort(): void {
    this.timers.dispose();
    this.events.abort();
  }
}
