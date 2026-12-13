import type {
  CheckResult,
  ClientDefinition,
  Page,
  PublicEvent,
  RunQuery,
  SendRequest,
} from '@zf/client';
import type { HostCatalog, HostMachine } from './catalog.ts';
import type { ProjectHostOptions } from './options.ts';
import type { HostReader } from './reader.ts';
import { validateLimit, publicCheck, requireIdentity, requirePublicEvent } from './validation.ts';
import type { RunViews } from './views.ts';

export class HostControls {
  readonly #catalog: HostCatalog;
  readonly #reader: HostReader;
  readonly #views: RunViews;
  readonly #options: ProjectHostOptions;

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

  public async check(request: Omit<SendRequest, 'requestId'>): Promise<CheckResult> {
    const view = await this.#reader.read(request);
    if (view.parentRunId !== undefined) {
      throw new Error('A durable child is controlled by its parent');
    }
    const { machine, definition } = this.#resolve(view.machineId);
    if (definition === undefined) {
      throw new Error('This machine has no public event capability');
    }
    const event = requirePublicEvent(
      definition.contract.events,
      definition.parseEvent(request.event),
    );
    return this.#evaluate(machine, definition, request.runId, event);
  }

  public async query(query: RunQuery): Promise<Page<unknown>> {
    validateLimit(query.limit);
    const view = await this.#reader.read(query);
    const { machine, definition } = this.#resolve(view.machineId);
    if (definition?.query === undefined || !definition.contract.queries.includes(query.name)) {
      throw new Error('Query is not declared in the client contract');
    }
    const snapshot =
      this.#views.snapshot(query.runId) ??
      (await this.#catalog.locate(query.runId)).stored.checkpoint.snapshot;
    const page = await this.#runQuery(machine, definition, snapshot, query);
    if (page.items.length > query.limit) {
      throw new Error('Query exceeds its requested bound');
    }
    return structuredClone(page);
  }

  #resolve(machineId: string): {
    readonly machine: HostMachine;
    readonly definition: ClientDefinition | undefined;
  } {
    const machine = this.#catalog.machine(machineId);
    requireIdentity(machine.env.logic, machineId);
    return { machine, definition: this.#options.definitions?.[machineId] };
  }

  async #evaluate(
    machine: HostMachine,
    definition: ClientDefinition,
    runId: string,
    event: PublicEvent,
  ): Promise<CheckResult> {
    const live = this.#views.snapshot(runId);
    const choices = definition === machine.env.client ? machine.env.modelChoices : undefined;
    if (choices && event.type === 'SET_MODEL') {
      const snapshot = live ?? (await this.#catalog.locate(runId)).stored.checkpoint.snapshot;
      if (!(await choices.accepts(snapshot, event))) {
        return {
          status: 'rejected',
          rejections: [{ source: 'machine', reasons: [{ type: 'rejected' }] }],
        };
      }
    }
    return hasCheck(live) ? publicCheck(live.check(event)) : { status: 'unknown' };
  }

  async #runQuery(
    machine: HostMachine,
    definition: ClientDefinition,
    snapshot: unknown,
    query: RunQuery,
  ): Promise<Page<unknown>> {
    if (query.name === 'models' && definition === machine.env.client && machine.env.modelChoices) {
      return machine.env.modelChoices.query(snapshot, query);
    }
    if (!definition.query) {
      throw new Error('Query is not declared in the client contract');
    }
    return definition.query(snapshot, query);
  }
}

const hasCheck = (
  snapshot: unknown,
): snapshot is { readonly check: (event: unknown) => CheckResult } =>
  typeof snapshot === 'object' &&
  snapshot !== null &&
  'check' in snapshot &&
  typeof snapshot.check === 'function';
