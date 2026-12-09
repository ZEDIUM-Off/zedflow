import type { CredentialBarrier } from '@zf/ai';
import {
  type Actor,
  type AnyActorLogic,
  createActor,
  type EventFromLogic,
  type InputFrom,
  type InspectionEvent,
  type OutputFrom,
  type SendableEventFromLogic,
  type SnapshotFrom,
  StateMachine,
  toPromise,
  waitFor,
} from 'xstate';
import { bindKitActors } from '../paradigm/bind-kit-actors.ts';
import type { KitActors } from '../paradigm/kit-services.ts';
import { ActivityCorrelator } from '../inspect/activity.ts';

export interface MachineHarnessOptions<TLogic extends AnyActorLogic> {
  readonly input?: InputFrom<TLogic>;
  readonly runId?: string;
  readonly machineId?: string;
  readonly credentials?: CredentialBarrier;
  readonly simulate?: boolean;
  readonly actors?: Partial<KitActors>;
}

export interface UnhandledEventRecord<TLogic extends AnyActorLogic> {
  readonly event: EventFromLogic<TLogic>;
  readonly snapshot: SnapshotFrom<TLogic>;
}

interface ActorHooks<TLogic extends AnyActorLogic> {
  readonly inspect: (event: InspectionEvent) => void;
  readonly onUnhandledEvent: (
    event: EventFromLogic<TLogic>,
    snapshot: SnapshotFrom<TLogic>,
  ) => void;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const readStateValue = (snapshot: unknown): unknown =>
  isRecord(snapshot) && 'value' in snapshot ? snapshot['value'] : undefined;

const deepEqualJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

const recordStateValue = (trajectory: unknown[], value: unknown): void => {
  if (value === undefined) {
    return;
  }
  const last = trajectory[trajectory.length - 1];
  if (trajectory.length === 0 || !deepEqualJson(last, value)) {
    trajectory.push(value);
  }
};

const createInspectableActor = <TLogic extends AnyActorLogic>(
  logic: TLogic,
  options: MachineHarnessOptions<TLogic>,
  hooks: ActorHooks<TLogic>,
): Actor<TLogic> =>
  createActor(logic as AnyActorLogic, {
    ...(options.input !== undefined ? { input: options.input } : {}),
    ...(options.simulate === true ? { simulate: true } : {}),
    inspect: hooks.inspect,
    onUnhandledEvent: hooks.onUnhandledEvent as (
      event: EventFromLogic<AnyActorLogic>,
      snapshot: SnapshotFrom<AnyActorLogic>,
    ) => void,
  }) as Actor<TLogic>;

const readSnapshotStatus = (snapshot: unknown): string | undefined =>
  isRecord(snapshot) && typeof snapshot['status'] === 'string' ? snapshot['status'] : undefined;

const readSnapshotOutput = (snapshot: unknown): unknown =>
  isRecord(snapshot) && 'output' in snapshot ? snapshot['output'] : undefined;

export class MachineTestHarness<TLogic extends AnyActorLogic> {
  public readonly actor: Actor<TLogic>;
  public readonly correlator: ActivityCorrelator;
  readonly #trajectory: unknown[] = [];
  readonly #inspectionEvents: InspectionEvent[] = [];
  readonly #unhandledEvents: UnhandledEventRecord<TLogic>[] = [];
  public readonly unhandledEvents: readonly UnhandledEventRecord<TLogic>[] = this.#unhandledEvents;

  public constructor(logic: TLogic, options: MachineHarnessOptions<TLogic> = {}) {
    this.correlator = new ActivityCorrelator({
      runId: options.runId ?? 'test-run',
      machineId: options.machineId ?? 'test-machine',
      ...(options.credentials !== undefined ? { credentials: options.credentials } : {}),
    });
    const inspect = (event: InspectionEvent): void => {
      this.#inspectionEvents.push(event);
      this.correlator.inspect(event);
    };
    const onUnhandledEvent = (
      event: EventFromLogic<TLogic>,
      snapshot: SnapshotFrom<TLogic>,
    ): void => {
      this.#unhandledEvents.push({ event, snapshot });
    };
    this.actor = createInspectableActor(
      logic instanceof StateMachine ? bindKitActors(logic, options.actors ?? {}) : logic,
      options,
      { inspect, onUnhandledEvent },
    );
    this.actor.subscribe((snapshot) => {
      recordStateValue(this.#trajectory, readStateValue(snapshot));
    });
  }

  public get trajectory(): readonly unknown[] {
    return [...this.#trajectory];
  }

  public get inspectionEvents(): readonly InspectionEvent[] {
    return [...this.#inspectionEvents];
  }

  public start(): this {
    this.actor.start();
    recordStateValue(this.#trajectory, readStateValue(this.actor.getSnapshot()));
    return this;
  }

  public send(event: SendableEventFromLogic<TLogic>): this {
    this.actor.send(event);
    return this;
  }

  public snapshot(): SnapshotFrom<TLogic> {
    return this.actor.getSnapshot();
  }

  public async waitForState(
    predicate: (snapshot: SnapshotFrom<TLogic>) => boolean,
    timeoutMs = 5_000,
  ): Promise<SnapshotFrom<TLogic>> {
    return waitFor(this.actor, predicate, { timeout: timeoutMs });
  }

  public async waitForDone(timeoutMs = 5_000): Promise<OutputFrom<TLogic>> {
    await waitFor(
      this.actor,
      (snap) => {
        const status = readSnapshotStatus(snap);
        return status === 'done' || status === 'error';
      },
      { timeout: timeoutMs },
    );
    return toPromise(this.actor);
  }

  public stop(): this {
    this.actor.stop();
    return this;
  }

  public assertVisited(expectedState: unknown): void {
    const matched = this.#trajectory.some((entry) => deepEqualJson(entry, expectedState));
    if (!matched) {
      throw new Error(
        `Expected machine to visit state ${JSON.stringify(expectedState)}; trajectory: ${JSON.stringify(this.#trajectory)}`,
      );
    }
  }

  public assertOutput(expectedOutput: unknown): void {
    const current = this.actor.getSnapshot();
    const status = readSnapshotStatus(current);
    if (status !== 'done') {
      throw new Error(`Expected machine status "done", received "${String(status)}"`);
    }
    const output = readSnapshotOutput(current);
    if (!deepEqualJson(output, expectedOutput)) {
      throw new Error(
        `Output mismatch: expected ${JSON.stringify(expectedOutput)}, received ${JSON.stringify(output)}`,
      );
    }
  }
}
