import type { CheckResult, Page, RunQuery, SendRequest } from '@zf/client';
import type { HostCatalog } from './catalog.ts';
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
    requireIdentity(this.#catalog.machine(view.machineId).env.logic, view.machineId);
    const definition = this.#options.definitions?.[view.machineId];
    if (definition === undefined) {
      throw new Error('This machine has no public event capability');
    }
    const event = requirePublicEvent(
      definition.contract.events,
      definition.parseEvent(request.event),
    );
    const snapshot = this.#views.snapshot(request.runId);
    if (hasCheck(snapshot)) {
      return publicCheck(snapshot.check(event));
    }
    return { status: 'unknown' };
  }

  public async query(query: RunQuery): Promise<Page<unknown>> {
    validateLimit(query.limit);
    const view = await this.#reader.read(query);
    requireIdentity(this.#catalog.machine(view.machineId).env.logic, view.machineId);
    const definition = this.#options.definitions?.[view.machineId];
    if (definition?.query === undefined || !definition.contract.queries.includes(query.name)) {
      throw new Error('Query is not declared in the client contract');
    }
    const snapshot =
      this.#views.snapshot(query.runId) ??
      (await this.#catalog.locate(query.runId)).stored.checkpoint.snapshot;
    const page = definition.query(snapshot, query);
    if (page.items.length > query.limit) {
      throw new Error('Query exceeds its requested bound');
    }
    return structuredClone(page);
  }
}

const hasCheck = (
  snapshot: unknown,
): snapshot is { readonly check: (event: unknown) => CheckResult } =>
  typeof snapshot === 'object' &&
  snapshot !== null &&
  'check' in snapshot &&
  typeof snapshot.check === 'function';
