import type { DurableRunner } from '@zf/durable';
import type {
  ClientDefinition,
  PublicEvent,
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
import type { RunViews } from './views.ts';
import { StartAdmissions } from './start-admissions.ts';
import { launchExecution, type Execution, type LaunchOptions } from './launch.ts';

const parsePublicEvent = (
  definition: ClientDefinition | undefined,
  raw: PublicEvent,
): { readonly definition: ClientDefinition; readonly event: PublicEvent } => {
  if (definition === undefined) {
    throw new Error('This machine has no public event capability');
  }
  return {
    definition,
    event: requirePublicEvent(definition.contract.events, definition.parseEvent(raw)),
  };
};

const acceptsChoice = (
  machine: HostMachine,
  definition: ClientDefinition,
  snapshot: unknown,
  event: PublicEvent,
): Promise<boolean> => {
  const choices = definition === machine.env.client ? machine.env.modelChoices : undefined;
  return choices ? choices.accepts(snapshot, event) : Promise.resolve(true);
};

const publicSendResult = (result: SendResult): SendResult => ({
  ...result,
  ...(result.checkResult === undefined ? {} : { checkResult: publicCheck(result.checkResult) }),
});

export class HostExecution {
  readonly #catalog: HostCatalog;
  readonly #reader: HostReader;
  readonly #views: RunViews;
  readonly #options: ProjectHostOptions;
  readonly #executions = new Map<string, Execution>();
  readonly #starts: StartAdmissions;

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
    this.#starts = new StartAdmissions(catalog, reader);
  }

  public async start(request: StartRequest): Promise<RunInfo> {
    this.#catalog.assertProject(request.projectId);
    requireRequestId(request.requestId);
    const machine = this.#catalog.machine(request.machineId);
    requireIdentity(machine.env.logic, request.machineId);
    const input = (this.#options.definitions?.[request.machineId]?.parseInput ?? emptyInput)(
      request.input ?? {},
    );
    return this.#starts.start(
      request,
      (runId) => this.#launch(machine, machine.runner, runId, { start: { input } }).first,
    );
  }

  public async resume(target: RunTarget): Promise<RunInfo> {
    const { machine, view, runner } = await this.#control(target);
    if (view.status !== 'waiting' && view.status !== 'running') {
      throw new Error('Only active runs can resume');
    }
    return (await this.#ensure(machine, runner, target.runId)).first;
  }

  public async send(request: SendRequest): Promise<SendResult> {
    requireRequestId(request.requestId);
    const { machine, view, runner, stored } = await this.#control(request);
    const { definition, event } = parsePublicEvent(
      this.#options.definitions?.[view.machineId],
      request.event,
    );
    if (await runner.backend.loadRequest?.(`send:${request.runId}:${request.requestId}`)) {
      return { status: 'duplicate', persisted: false };
    }
    if (view.status !== 'running' && view.status !== 'waiting') {
      return { status: 'ended', persisted: false };
    }
    const snapshot = this.#views.snapshot(request.runId) ?? stored.checkpoint.snapshot;
    if (!(await acceptsChoice(machine, definition, snapshot, event))) {
      return {
        status: 'rejected',
        persisted: false,
        checkResult: {
          status: 'rejected',
          rejections: [{ source: 'machine', reasons: [{ type: 'rejected' }] }],
        },
      };
    }
    return publicSendResult(await this.#deliver(machine, runner, { ...request, event }));
  }

  async #deliver(
    machine: HostMachine,
    runner: DurableRunner,
    request: SendRequest,
  ): Promise<SendResult> {
    const existing = this.#executions.get(request.runId);
    if (existing !== undefined) {
      const connection = await existing.connection;
      const result = await connection.send(request.event, { requestId: request.requestId })
        .completion;
      if (result.status !== 'ended') {
        return result;
      }
      await existing.settled;
      return this.#deliver(machine, runner, request);
    }
    const completion = deferred<SendResult>();
    const execution = this.#launch(machine, runner, request.runId, {
      start: undefined,
      enqueue: (connection) => {
        void connection
          .send(request.event, { requestId: request.requestId })
          .completion.then(completion.resolve, completion.reject);
      },
    });
    void execution.first.catch(completion.reject);
    return completion.promise;
  }

  async #control(target: RunTarget): Promise<{
    readonly machine: HostMachine;
    readonly view: RunView;
    readonly runner: DurableRunner;
    readonly stored: Awaited<ReturnType<HostCatalog['locate']>>['stored'];
  }> {
    const view = await this.#reader.read(target);
    if (view.parentRunId !== undefined) {
      throw new Error('A durable child is controlled by its parent');
    }
    const machine = this.#catalog.machine(view.machineId);
    requireIdentity(machine.env.logic, view.machineId);
    const { runner, stored } = await this.#catalog.locate(target.runId);
    if (stored.machineId !== view.machineId) {
      throw new Error('Run identity changed');
    }
    return { machine, view, runner, stored };
  }

  async #ensure(machine: HostMachine, runner: DurableRunner, runId: string): Promise<Execution> {
    const existing = this.#executions.get(runId);
    if (existing !== undefined) {
      const phase = (await existing.connection).getSnapshot().phase;
      if (phase === 'opening' || phase === 'running') {
        return existing;
      }
      await existing.settled;
    }
    return this.#executions.get(runId) ?? this.#launch(machine, runner, runId);
  }

  #launch(
    machine: HostMachine,
    runner: DurableRunner,
    runId: string,
    options: Pick<LaunchOptions, 'start' | 'enqueue'> = { start: undefined },
  ): Execution {
    const execution = launchExecution(
      {
        machine,
        runner,
        runId,
        ...options,
        options: this.#options,
      },
      this.#reader.active,
      this.#views,
    );
    this.#executions.set(runId, execution);
    void execution.settled.finally(() => this.#executions.delete(runId));
    return execution;
  }
}
