import { describeStructure } from '../client/structure.ts';
import type { RunInfo, RunUpdate, RunView, Unsubscribe } from '@zf/client';
import type { LiveRunSnapshot } from '@zf/durable';
import type { AnyActorLogic } from 'xstate';
import { isRecord } from '../loader/ts-loader.ts';
import type { HostCatalog } from './catalog.ts';
import type { HostClientDefinition, HostRuntimeOptions } from './options.ts';

interface ViewRecord {
  readonly view: RunView;
  readonly snapshot: unknown;
  readonly stamp: string;
}

export class RunViews {
  readonly #options: HostRuntimeOptions;
  readonly #records = new Map<string, ViewRecord>();
  #version = 0;
  readonly #listeners = new Map<string, Set<(update: RunUpdate) => void>>();
  readonly #catalog: HostCatalog;

  public constructor(catalog: HostCatalog, options: HostRuntimeOptions) {
    this.#catalog = catalog;
    this.#options = options;
  }

  public snapshot(runId: string): unknown {
    return this.#records.get(runId)?.snapshot;
  }

  public release(runId: string): void {
    const record = this.#records.get(runId);
    if (record !== undefined) {
      this.#records.set(runId, { ...record, snapshot: undefined });
      this.#trim();
    }
  }

  public current(runId: string): RunView | undefined {
    return this.#records.get(runId)?.view;
  }

  public accept(info: RunInfo, snapshot: unknown, stamp: string): RunView {
    const existing = this.#records.get(info.runId);
    if (existing?.stamp === stamp) {
      return existing.view;
    }
    const view = this.#project(info, snapshot, ++this.#version);
    this.#records.set(info.runId, { view, snapshot: info.live ? snapshot : undefined, stamp });
    this.emit(info.runId, { type: 'snapshot', view });
    this.#trim();
    return view;
  }

  public live(info: RunInfo, epoch: string, value: LiveRunSnapshot<AnyActorLogic>): void {
    if (value.snapshot === undefined) {
      return;
    }
    const status = value.phase === 'failed' ? 'error' : value.phase;
    if (status !== 'opening') {
      this.accept(
        {
          ...info,
          status,
          live: status === 'running',
          interactive: info.interactive && (status === 'running' || status === 'waiting'),
        },
        value.snapshot,
        `${epoch}:${String(value.revision)}`,
      );
    }
  }

  public observe(runId: string, receive: (update: RunUpdate) => void): Unsubscribe {
    const listeners = this.#listeners.get(runId) ?? new Set();
    listeners.add(receive);
    this.#listeners.set(runId, listeners);
    return () => {
      listeners.delete(receive);
      if (listeners.size === 0) {
        this.#listeners.delete(runId);
        this.#trim();
      }
    };
  }

  public emit(runId: string, update: RunUpdate): void {
    for (const receive of this.#listeners.get(runId) ?? []) {
      try {
        receive(structuredClone(update));
      } catch {
        // Observation cannot interrupt the owning writer or other observers.
      }
    }
  }

  #trim(): void {
    for (const [runId, record] of this.#records) {
      if (this.#records.size <= 128) {
        break;
      }
      if (record.snapshot === undefined && !this.#listeners.has(runId)) {
        this.#records.delete(runId);
      }
    }
  }

  #project(info: RunInfo, snapshot: unknown, version: number): RunView {
    const native = isRecord(snapshot) ? snapshot : {};
    const definition = this.#definition(info.machineId);
    const actorStatus = native['status'];
    return {
      ...info,
      version,
      state: native['value'] ?? null,
      ...structureFor(this.#catalog, this.#options, info.machineId, native),
      ...projectData(info.interactive, definition, snapshot),
      ...(isActorStatus(actorStatus) ? { actorStatus } : {}),
    };
  }

  #definition(machineId: string): HostClientDefinition | undefined {
    const logic = this.#catalog.machines.get(machineId)?.env.logic;
    return logic !== undefined && 'id' in logic && logic.id === machineId
      ? this.#options.definitions?.[machineId]
      : undefined;
  }
}

const projectData = (
  interactive: boolean,
  definition: HostClientDefinition | undefined,
  snapshot: unknown,
): Pick<RunView, 'data' | 'contract' | 'events'> =>
  definition
    ? {
        data: structuredClone(definition.project(snapshot)),
        contract: structuredClone(definition.contract),
        events: interactive ? Object.keys(definition.contract.events) : [],
      }
    : { data: {}, events: [] };

const structureFor = (
  catalog: HostCatalog,
  options: HostRuntimeOptions,
  machineId: string,
  native: Record<string, unknown>,
): Pick<RunView, 'structure'> =>
  options.flags.structure
    ? { structure: describeStructure(catalog.machines.get(machineId)?.env.logic, native) }
    : {};

const isActorStatus = (value: unknown): value is NonNullable<RunView['actorStatus']> =>
  value === 'active' || value === 'done' || value === 'error' || value === 'stopped';

export const toRunInfo = (view: RunInfo): RunInfo => ({
  projectId: view.projectId,
  runId: view.runId,
  machineId: view.machineId,
  status: view.status,
  live: view.live,
  interactive: view.interactive,
  ...(view.parentRunId === undefined ? {} : { parentRunId: view.parentRunId }),
  ...(view.createdAt === undefined ? {} : { createdAt: view.createdAt }),
  ...(view.updatedAt === undefined ? {} : { updatedAt: view.updatedAt }),
});
