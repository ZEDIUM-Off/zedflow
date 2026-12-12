import type { Page, RunFilter, RunInfo, RunTarget, RunView, Unsubscribe } from '@zf/client';
import type { RunIndexEntry } from '@zf/durable';
import type { HostCatalog } from './catalog.ts';
import type { ProjectHostOptions } from './options.ts';
import { pageItems } from './validation.ts';
import type { RunViews } from './views.ts';
import { RunPolling } from './polling.ts';

export class HostReader {
  readonly #catalog: HostCatalog;
  readonly #views: RunViews;
  readonly #options: ProjectHostOptions;
  public readonly active = new Set<string>();
  readonly #polling = new RunPolling(this.active, (target) => this.read(target));

  public constructor(catalog: HostCatalog, views: RunViews, options: ProjectHostOptions) {
    this.#catalog = catalog;
    this.#views = views;
    this.#options = options;
  }

  public info(entry: RunIndexEntry): RunInfo {
    return {
      projectId: this.#options.projectId,
      runId: entry.runId,
      machineId: entry.machineId,
      status: entry.status,
      live: this.active.has(entry.runId),
      interactive: this.#interactive(entry),
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      ...(entry.parentRunId === undefined ? {} : { parentRunId: entry.parentRunId }),
    };
  }

  public async runs(filter: RunFilter): Promise<Page<RunInfo>> {
    this.#catalog.assertProject(filter.projectId);
    const entries = new Map<string, RunIndexEntry>();
    for (const runner of this.#catalog.runners) {
      for (const entry of await runner.index.list()) {
        entries.set(entry.runId, entry);
      }
    }
    const matching = [...entries.values()].filter((entry) => this.#matches(entry, filter));
    matching.sort((left, right) => left.runId.localeCompare(right.runId));
    return pageItems(
      matching.map((entry) => this.info(entry)),
      filter,
    );
  }

  public async read(target: RunTarget): Promise<RunView> {
    this.#catalog.assertProject(target.projectId);
    const current = this.#views.current(target.runId);
    if (this.active.has(target.runId) && current !== undefined) {
      return structuredClone(current);
    }
    const { runner, stored } = await this.#catalog.locate(target.runId);
    const entry = await runner.index.get(target.runId);
    const latest = this.#views.current(target.runId);
    if (latest !== current && latest !== undefined) {
      return structuredClone(latest);
    }
    if (entry === undefined || entry.machineId !== stored.machineId) {
      throw new Error('Run index and checkpoint identity do not match');
    }
    return structuredClone(
      this.#views.accept(
        this.info(entry),
        stored.checkpoint.snapshot,
        JSON.stringify([stored.savedAt, entry.updatedAt, entry.checkpointCount, entry.status]),
      ),
    );
  }

  public async subscribe(
    target: RunTarget,
    receive: Parameters<RunViews['observe']>[1],
  ): Promise<Unsubscribe> {
    this.#catalog.assertProject(target.projectId);
    let ready = false;
    const remove = this.#views.observe(target.runId, (update) => {
      if (ready) {
        receive(update);
      }
    });
    try {
      const view = await this.read(target);
      receive({ type: 'snapshot', view });
      ready = true;
      this.#latest(view, receive);
      return this.#poll(target, remove);
    } catch (error) {
      remove();
      throw error;
    }
  }

  #latest(view: RunView, receive: Parameters<RunViews['observe']>[1]): void {
    const latest = this.#views.current(view.runId);
    if (latest !== undefined && latest.version > view.version) {
      receive({ type: 'snapshot', view: structuredClone(latest) });
    }
  }

  #poll(target: RunTarget, remove: Unsubscribe): Unsubscribe {
    const stop = this.#polling.watch(target);
    return () => {
      stop();
      remove();
    };
  }

  #matches(entry: RunIndexEntry, filter: RunFilter): boolean {
    return (
      (this.#options.machineId === undefined || entry.machineId === this.#options.machineId) &&
      (filter.machineId === undefined || entry.machineId === filter.machineId) &&
      (filter.parentRunId === undefined || entry.parentRunId === filter.parentRunId) &&
      (filter.status === undefined || entry.status === filter.status)
    );
  }

  #interactive(entry: RunIndexEntry): boolean {
    const definition = this.#options.definitions?.[entry.machineId];
    return (
      entry.parentRunId === undefined &&
      definition !== undefined &&
      Object.keys(definition.contract.events).length > 0 &&
      (entry.status === 'running' || entry.status === 'waiting')
    );
  }
}
