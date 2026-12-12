import type { RunStructure } from './structure.ts';
import type { ClientContract } from './host-contract.ts';
import type { ActorStatus, CheckResult } from './actor-source.ts';
import type { MachineMetadata, RunStatus } from './machine-client.ts';
import type { Page, PageRequest } from './query.ts';
import type { Unsubscribe } from './readable.ts';

export interface ProjectInfo {
  readonly id: string;
  readonly name?: string;
}

export interface ProjectTarget {
  readonly projectId: string;
}

export interface RunTarget extends ProjectTarget {
  readonly runId: string;
}

export interface RunFilter extends ProjectTarget, PageRequest {
  readonly machineId?: string;
  readonly parentRunId?: string;
  readonly status?: RunStatus;
}

export interface RunInfo extends RunTarget {
  readonly machineId: string;
  readonly status: RunStatus;
  readonly live: boolean;
  readonly interactive: boolean;
  readonly parentRunId?: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface PublicEvent extends Readonly<Record<string, unknown>> {
  readonly type: string;
}

export interface RunView extends RunInfo {
  /** Monotonic across wakeups and reattachments to this host. A new host starts a new epoch. */
  readonly version: number;
  readonly state: unknown;
  readonly structure?: RunStructure;
  readonly actorStatus?: ActorStatus;
  /** Explicit projections only. No raw context, messages, credentials or effect payloads. */
  readonly data: Readonly<Record<string, unknown>>;
  readonly events: readonly string[];
  readonly contract?: ClientContract;
}

export interface SendRequest extends RunTarget {
  readonly event: PublicEvent;
  readonly requestId: string;
}

export interface SendResult {
  readonly status: 'applied' | 'rejected' | 'duplicate' | 'full' | 'ended' | 'cancelled' | 'failed';
  readonly persisted: boolean;
  readonly checkResult?: CheckResult;
}

export interface StartRequest extends ProjectTarget {
  readonly machineId: string;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly requestId: string;
}

export type RunUpdate =
  | { readonly type: 'snapshot'; readonly view: RunView }
  | { readonly type: 'activity'; readonly event: PublicEvent }
  | { readonly type: 'emitted'; readonly event: PublicEvent }
  | { readonly type: 'gap'; readonly dropped: number };

export interface RunQuery extends RunTarget, PageRequest {
  readonly name: string;
  readonly args?: Readonly<Record<string, unknown>>;
}

/** A capability-scoped host. Local consumers and ZCP peers use the same operations. */
export interface ZedflowClient {
  readonly projects: () => Promise<readonly ProjectInfo[]>;
  readonly machines: (target: ProjectTarget) => Promise<readonly MachineMetadata[]>;
  readonly runs: (filter: RunFilter) => Promise<Page<RunInfo>>;
  readonly read: (target: RunTarget) => Promise<RunView>;
  /** Deliver the initial snapshot before resolving, then ordered changes. Unsubscribe never stops a run. */
  readonly subscribe: (
    target: RunTarget,
    receive: (update: RunUpdate) => void,
  ) => Promise<Unsubscribe>;
  readonly query?: (query: RunQuery) => Promise<Page<unknown>>;
  readonly check?: (request: Omit<SendRequest, 'requestId'>) => Promise<CheckResult>;
  readonly send?: (request: SendRequest) => Promise<SendResult>;
  readonly start?: (request: StartRequest) => Promise<RunInfo>;
  readonly resume?: (target: RunTarget) => Promise<RunInfo>;
}
