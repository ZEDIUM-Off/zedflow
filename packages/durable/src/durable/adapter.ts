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
import type { DeadLetterTraceInput } from '../trace/jsonl-sink.ts';
import {
  type DurableEffectJournal,
  type EffectPolicyResolver,
  computeEffectKey,
  resolvePolicyForActor,
} from './effect-journal.ts';
import type { ChildMachineHost } from './child-host.ts';
import { EventQueue } from './event-queue.ts';
import { DurableTimerScheduler, toTimerEvent } from './timers.ts';

export interface HostDurableAdapterOptions {
  readonly runId: string;
  readonly children?: ChildMachineHost | undefined;
  readonly now?: () => number;
  readonly liveTimers?: boolean;
  readonly transitionIndex?: number;
  readonly signal?: AbortSignal;
  readonly journal?: DurableEffectJournal;
  readonly resolveEffectPolicy?: EffectPolicyResolver;
  readonly getRootAddress?: () => string | undefined;
  readonly deliverChildTimer?: (sourceAddress: string, event: AnyEventObject) => void;
  readonly onDeadLetter?: (record: DeadLetterTraceInput) => void;
}

const executeMemoizedAction = (
  memoized: Map<string, Promise<void>>,
  id: string,
  exec: () => void | PromiseLike<void>,
): Promise<void> => {
  const existing = memoized.get(id);
  if (existing !== undefined) {
    return existing;
  }
  const execution = Promise.resolve()
    .then(() => exec())
    .then(() => undefined)
    .catch((error: unknown) => {
      memoized.delete(id);
      throw error;
    });
  memoized.set(id, execution);
  return execution;
};

const trackInFlight = (
  inFlight: Set<Promise<unknown>>,
  promise: Promise<unknown>,
  onSettled?: () => void,
): Promise<unknown> => {
  inFlight.add(promise);
  void promise
    .then(
      () => undefined,
      () => undefined,
    )
    .then(() => {
      inFlight.delete(promise);
      onSettled?.();
    });
  return promise;
};

const bindSignal = (timers: DurableTimerScheduler, signal?: AbortSignal): void => {
  if (signal?.aborted) {
    timers.dispose();
  } else if (signal !== undefined) {
    signal.addEventListener('abort', () => timers.dispose(), { once: true });
  }
};

export class HostDurableAdapter<
  TLogic extends AnyActorLogic = AnyActorLogic,
> implements DurableExecutionAdapter<TLogic> {
  public readonly executionId: string;
  public readonly transitionIndex?: number;
  public readonly events: EventQueue;
  public readonly timers: DurableTimerScheduler;
  public restoring = false;
  public dirty = false;
  public readonly children: ChildMachineHost | undefined;
  public readonly now: () => number;
  readonly #journal: DurableEffectJournal | undefined;
  readonly #resolveEffectPolicy: EffectPolicyResolver | undefined;
  readonly #onDeadLetter: ((record: DeadLetterTraceInput) => void) | undefined;
  readonly #memoizedActions = new Map<string, Promise<void>>();
  readonly #activeEffectKeys = new Map<string, string>();
  readonly #inFlightLogic = new Set<Promise<unknown>>();
  public readonly inFlightLogic: ReadonlySet<Promise<unknown>> = this.#inFlightLogic;

  public constructor(options: HostDurableAdapterOptions) {
    this.executionId = assertValidRunId(options.runId);
    this.children = options.children;
    if (options.transitionIndex !== undefined) {
      this.transitionIndex = options.transitionIndex;
    }
    this.now = options.now ?? Date.now;
    this.#journal = options.journal;
    this.#resolveEffectPolicy = options.resolveEffectPolicy;
    this.#onDeadLetter = options.onDeadLetter;
    this.events = new EventQueue(options.signal);
    this.timers = new DurableTimerScheduler({
      now: this.now,
      live: options.liveTimers ?? true,
      onFire: (record) => {
        const event = toTimerEvent(record.timer);
        const rootAddr = options.getRootAddress?.();
        if (
          options.deliverChildTimer !== undefined &&
          rootAddr !== undefined &&
          record.sourceAddress !== rootAddr
        ) {
          options.deliverChildTimer(record.sourceAddress, event);
          return;
        }
        this.events.push(event);
      },
    });
    bindSignal(this.timers, options.signal);
  }

  public runtime(): Partial<ActorSystemRuntime> {
    return this.children?.runtime ?? {};
  }

  public enqueueRootEvent(_source: AnyActor | undefined, event: AnyEventObject): void {
    this.events.push(event);
  }

  public waitForEvent(_metadata: DurableWaitMetadata): Promise<AnyEventObject> {
    this.timers.advanceTo(this.now());
    return this.events.take();
  }

  public scheduleTimer(source: AnyActor, timer: TimerKey, delay: number): void {
    this.dirty = true;
    this.timers.schedule(source.address, timer, delay);
  }

  public cancelTimer(source: AnyActor, timer: TimerKey): void {
    this.dirty = true;
    this.timers.cancel(source.address, timer);
  }

  public executeAction(
    action: CustomExecutableEffect,
    metadata: DurableEffectMetadata,
    runtime: Partial<ActorSystemRuntime>,
  ): Promise<void> {
    if (this.#journal !== undefined) {
      return this.#journal.executeAction(`action:${metadata.id}`, () => action.exec(runtime));
    }
    return executeMemoizedAction(this.#memoizedActions, metadata.id, () => action.exec(runtime));
  }

  public runLogic(actor: AnyActor, exec: () => PromiseLike<unknown>): PromiseLike<unknown> {
    if (this.#journal === undefined) {
      return trackInFlight(this.#inFlightLogic, Promise.resolve(exec()));
    }
    const effectKey = this.#journal.resolveLogicKey(computeEffectKey(actor), this.restoring);
    this.#activeEffectKeys.set(actor.address, effectKey);
    const resolution = resolvePolicyForActor(actor, this.#resolveEffectPolicy);
    const promise = this.#journal.runLogic(effectKey, actor, exec, resolution);
    return trackInFlight(this.#inFlightLogic, promise, () => {
      if (this.#activeEffectKeys.get(actor.address) === effectKey) {
        this.#activeEffectKeys.delete(actor.address);
      }
    });
  }

  public runStep(actor: AnyActor, key: string, exec: () => unknown): unknown {
    if (this.#journal === undefined) {
      return exec();
    }
    const effectKey = this.#activeEffectKeys.get(actor.address) ?? computeEffectKey(actor);
    return this.#journal.runStep(`${effectKey}:step:${key}`, exec);
  }

  public deadLetter(
    source: AnyActor | undefined,
    target: AnyActor | undefined,
    event: AnyEventObject,
    reason: Parameters<ActorSystemRuntime['deadLetter']>[3],
  ): void {
    this.#onDeadLetter?.({
      event,
      reason,
      ...(source !== undefined ? { sourceAddress: source.address } : {}),
      ...(target !== undefined ? { targetAddress: target.address, targetId: target.id } : {}),
    });
  }

  public abort(): void {
    this.timers.dispose();
    this.events.abort();
  }
}
