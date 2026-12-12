import type { LiveRunConnection } from '@zf/durable';
import type { AnyActorLogic } from 'xstate';
import type {
  RunInfo,
  RunView,
  RunTarget,
  SendRequest,
  SendResult,
  StartRequest,
} from '@zf/client';
import type { HostCatalog, HostMachine } from './catalog.ts';
import { deferred } from './deferred.ts';
import type { ProjectHostOptions } from './options.ts';
import type { HostReader } from './reader.ts';
import {
  emptyInput,
  publicCheck,
  requireIdentity,
  requirePublicEvent,
  requireRequestId,
} from './validation.ts';
import { toRunInfo, type RunViews } from './views.ts';
import { launchExecution, type Execution } from './launch.ts';

export class HostExecution {
  readonly #catalog: HostCatalog;
  readonly #reader: HostReader;
  readonly #views: RunViews;
  readonly #options: ProjectHostOptions;
  readonly #executions = new Map<string, Execution>();
  readonly #starts = new Map<string, StartAdmission>();

  public constructor(
    catalog: HostCatalog,
    reader: HostReader,
    views: RunViews,
    options: ProjectHostOptions,
  ) {
    this.#catalog = catalog;
    this.#reader = reader;
    this.#views = views;
    this.#options = options;
  }

  public async start(request: StartRequest): Promise<RunInfo> {
    this.#catalog.assertProject(request.projectId);
    requireRequestId(request.requestId);
    const machine = this.#catalog.machine(request.machineId);
    requireIdentity(machine.env.logic, request.machineId);
    const input = (this.#options.definitions?.[request.machineId]?.parseInput ?? emptyInput)(
      request.input ?? {},
    );
    const previous = this.#previousStart(request);
    if (previous !== undefined) {
      return previous;
    }
    const result = this.#start(machine, request, input);
    this.#starts.set(request.requestId, { machineId: request.machineId, result });
    return result;
  }

  public async resume(target: RunTarget): Promise<RunInfo> {
    const { machine, view } = await this.#control(target);
    if (view.status !== 'waiting' && view.status !== 'running') {
      throw new Error('Only active runs can resume');
    }
    return (await this.#ensure(machine, target.runId)).first;
  }

  public async send(request: SendRequest): Promise<SendResult> {
    requireRequestId(request.requestId);
    const { machine, view } = await this.#control(request);
    const definition = this.#options.definitions?.[view.machineId];
    if (definition === undefined) {
      throw new Error('This machine has no public event capability');
    }
    const event = requirePublicEvent(
      definition.contract.events,
      definition.parseEvent(request.event),
    );
    if (view.status !== 'running' && view.status !== 'waiting') {
      return { status: 'ended', persisted: false };
    }
    const result = await this.#deliver(machine, { ...request, event });
    return {
      ...result,
      ...(result.checkResult === undefined ? {} : { checkResult: publicCheck(result.checkResult) }),
    };
  }

  async #deliver(machine: HostMachine, request: SendRequest): Promise<SendResult> {
    const existing = this.#executions.get(request.runId);
    if (existing !== undefined) {
      const connection = await existing.connection;
      const result = await connection.send(request.event, { requestId: request.requestId })
        .completion;
      if (result.status !== 'ended') {
        return result;
      }
      await existing.settled;
      return this.#deliver(machine, request);
    }
    const completion = deferred<SendResult>();
    const execution = this.#launch(machine, request.runId, undefined, (connection) => {
      void connection
        .send(request.event, { requestId: request.requestId })
        .completion.then(completion.resolve, completion.reject);
    });
    void execution.first.catch(completion.reject);
    return completion.promise;
  }

  #previousStart(request: StartRequest): Promise<RunInfo> | undefined {
    const previous = this.#starts.get(request.requestId);
    if (previous !== undefined && previous.machineId !== request.machineId) {
      throw new Error('requestId belongs to a different machine');
    }
    return previous?.result;
  }

  async #control(
    target: RunTarget,
  ): Promise<{ readonly machine: HostMachine; readonly view: RunView }> {
    const view = await this.#reader.read(target);
    const machine = this.#catalog.machine(view.machineId);
    requireIdentity(machine.env.logic, view.machineId);
    return { machine, view };
  }

  async #start(
    machine: HostMachine,
    request: StartRequest,
    input: Readonly<Record<string, unknown>>,
  ): Promise<RunInfo> {
    for (const runner of this.#catalog.runners) {
      const previous = await runner.backend.loadRequest?.(`start:${request.requestId}`);
      if (previous !== undefined) {
        const view = await this.#reader.read({ ...request, runId: previous.runId });
        if (view.machineId !== request.machineId) {
          throw new Error('requestId belongs to a different machine');
        }
        return toRunInfo(view);
      }
    }
    return this.#launch(machine, `run-${globalThis.crypto.randomUUID()}`, {
      input,
      requestId: request.requestId,
    }).first;
  }

  async #ensure(machine: HostMachine, runId: string): Promise<Execution> {
    const existing = this.#executions.get(runId);
    if (existing !== undefined) {
      const phase = (await existing.connection).getSnapshot().phase;
      if (phase === 'opening' || phase === 'running') {
        return existing;
      }
      await existing.settled;
    }
    return this.#executions.get(runId) ?? this.#launch(machine, runId);
  }

  #launch(
    machine: HostMachine,
    runId: string,
    start?: { readonly input: Readonly<Record<string, unknown>>; readonly requestId: string },
    enqueue?: (connection: LiveRunConnection<AnyActorLogic>) => void,
  ): Execution {
    const execution = launchExecution(
      {
        machine,
        runId,
        start,
        options: this.#options,
        ...(enqueue === undefined ? {} : { enqueue }),
      },
      this.#reader.active,
      this.#views,
    );
    this.#executions.set(runId, execution);
    void execution.settled.finally(() => this.#executions.delete(runId));
    return execution;
  }
}

interface StartAdmission {
  readonly machineId: string;
  readonly result: Promise<RunInfo>;
}
