import type { CheckResult, Page, PublicEvent, RunQuery, SendRequest } from '@zf/client';
import type { HostCatalog } from './catalog.ts';
import { eventGuardFor, type HostClientDefinition, type HostRuntimeOptions } from './options.ts';
import type { HostReader } from './reader.ts';
import { validateLimit, publicCheck, requireIdentity, requirePublicEvent } from './validation.ts';
import type { RunViews } from './views.ts';

export class HostControls {
  readonly #catalog: HostCatalog;
  readonly #reader: HostReader;
  readonly #views: RunViews;
  readonly #options: HostRuntimeOptions;

  public constructor(
    catalog: HostCatalog,
    reader: HostReader,
    views: RunViews,
    options: HostRuntimeOptions,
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
    const definition = this.#definition(view.machineId);
    if (definition === undefined) {
      throw new Error('This machine has no public event capability');
    }
    const event = requirePublicEvent(
      definition.contract.events,
      definition.parseEvent(request.event),
    );
    return this.#evaluate(definition, request.runId, event);
  }

  public async query(query: RunQuery): Promise<Page<unknown>> {
    validateLimit(query.limit);
    const view = await this.#reader.read(query);
    const definition = this.#definition(view.machineId);
    if (definition?.query === undefined || !definition.contract.queries.includes(query.name)) {
      throw new Error('Query is not declared in the client contract');
    }
    const snapshot = await this.#snapshot(query.runId);
    const page = await definition.query(snapshot, query);
    if (page.items.length > query.limit) {
      throw new Error('Query exceeds its requested bound');
    }
    return structuredClone(page);
  }

  #definition(machineId: string): HostClientDefinition | undefined {
    requireIdentity(this.#catalog.machine(machineId).env.logic, machineId);
    return this.#options.definitions?.[machineId];
  }

  async #snapshot(runId: string): Promise<unknown> {
    return (
      this.#views.snapshot(runId) ?? (await this.#catalog.locate(runId)).stored.checkpoint.snapshot
    );
  }

  async #evaluate(
    definition: HostClientDefinition,
    runId: string,
    event: PublicEvent,
  ): Promise<CheckResult> {
    const live = this.#views.snapshot(runId);
    const guard = eventGuardFor(definition, event.type);
    if (guard) {
      const snapshot = live ?? (await this.#catalog.locate(runId)).stored.checkpoint.snapshot;
      if (!(await guard(snapshot, event))) {
        return publicCheck({ status: 'rejected' });
      }
    }
    return hasCheck(live) ? publicCheck(live.check(event)) : { status: 'unknown' };
  }
}

const hasCheck = (
  snapshot: unknown,
): snapshot is { readonly check: (event: unknown) => CheckResult } =>
  typeof snapshot === 'object' &&
  snapshot !== null &&
  'check' in snapshot &&
  typeof snapshot.check === 'function';
