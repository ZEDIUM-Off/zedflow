import type { AnyEventObject, AnyStateMachine, Snapshot } from 'xstate';
import type { StartRunOptions } from './runner-contract.ts';
import type { HostedChildDescriptor } from './checkpoint-rewrite.ts';

export const CHILD_SETTLED_EVENT = '@zf.durable.childSettled';

export interface ChildRunRequest {
  readonly descriptor: HostedChildDescriptor;
  readonly parentRunId: string;
  readonly logic: AnyStateMachine;
  readonly input: unknown;
  readonly signal: AbortSignal;
  readonly waitForTimers: boolean;
  readonly stop?: boolean;
  readonly event?: AnyEventObject;
  readonly onPark: () => void;
  readonly onReady: (send: (event: AnyEventObject) => void) => void;
  readonly onSnapshot: (snapshot: Snapshot<unknown>) => void;
}

export type ChildRunExecutor = (request: ChildRunRequest) => Promise<void>;

export const childRunOptions = (request: ChildRunRequest): StartRunOptions<AnyStateMachine> => ({
  runId: request.descriptor.childRunId,
  logic: request.logic,
  parentRunId: request.parentRunId,
  childActorId: request.descriptor.childActorId,
  signal: request.signal,
  input: request.input,
  waitForTimers: request.waitForTimers,
});

export class ChildRunSession {
  readonly #request: Omit<ChildRunRequest, 'signal' | 'onReady' | 'onPark' | 'event'>;
  readonly #execute: ChildRunExecutor;
  readonly #notify: (event: AnyEventObject) => void;
  readonly #controller = new AbortController();
  #send: ((event: AnyEventObject) => void) | undefined;
  #pending: Promise<void> | undefined;
  readonly #queued: AnyEventObject[] = [];
  #terminal = false;

  public constructor(
    request: Omit<ChildRunRequest, 'signal' | 'onReady' | 'onPark' | 'event'>,
    execute: ChildRunExecutor,
    notify: (event: AnyEventObject) => void,
  ) {
    this.#request = request;
    this.#execute = execute;
    this.#notify = notify;
  }

  public get pending(): boolean {
    return this.#pending !== undefined;
  }

  public start(event?: AnyEventObject): void {
    this.#pending = this.#execute({
      ...this.#request,
      signal: this.#controller.signal,
      ...(event !== undefined ? { event } : {}),
      onPark: () => {
        this.#send = undefined;
      },
      onReady: (send) => {
        this.#send = send;
        for (const queued of this.#queued.splice(0)) {
          send(queued);
        }
      },
      onSnapshot: (snapshot) => this.#publish(snapshot),
    })
      .catch((error: unknown) => this.#publishError(error))
      .finally(() => {
        this.#pending = undefined;
        this.#send = undefined;
        this.#notify({ type: CHILD_SETTLED_EVENT });
        if (this.#queued.length > 0 && !this.#terminal && !this.#controller.signal.aborted) {
          this.start();
        }
      });
  }

  public send(event: AnyEventObject): void {
    if (this.#terminal || this.#controller.signal.aborted) {
      return;
    }
    if (this.#send !== undefined) {
      this.#send(event);
    } else if (this.pending) {
      this.#queued.push(event);
    } else {
      this.start(event);
    }
  }

  public async dispose(): Promise<void> {
    if (!this.#terminal) {
      this.#controller.abort();
    }
    await this.#pending;
  }

  public async stop(): Promise<void> {
    await this.dispose();
    if (!this.#terminal) {
      await this.#execute({
        ...this.#request,
        signal: this.#controller.signal,
        stop: true,
        onPark: () => undefined,
        onReady: () => undefined,
      });
    }
  }

  #publish(snapshot: Snapshot<unknown>): void {
    this.#request.onSnapshot(snapshot);
    if (this.#controller.signal.aborted) {
      return;
    }
    const descriptor = this.#request.descriptor;
    const identity = { actorId: descriptor.childActorId, sessionId: descriptor.incarnation };
    if (snapshot.status === 'active' && descriptor.syncSnapshot === true) {
      this.#notify({ type: 'xstate.snapshot.actor', ...identity, snapshot });
    } else if (snapshot.status === 'done') {
      this.#terminal = true;
      this.#notify({ type: 'xstate.done.actor', ...identity, output: snapshot.output });
    } else if (snapshot.status === 'error') {
      this.#publishError(snapshot.error);
    }
  }

  #publishError(error: unknown): void {
    this.#terminal = true;
    if (!this.#controller.signal.aborted) {
      const descriptor = this.#request.descriptor;
      this.#notify({
        type: 'xstate.error.actor',
        actorId: descriptor.childActorId,
        sessionId: descriptor.incarnation,
        error,
      });
    }
  }
}
