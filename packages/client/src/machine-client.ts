import type { MachineGraph } from './structure.ts';
import type { ClientContract } from './host-contract.ts';
import type { ActorClient } from './actor-client.ts';
import type { Page, PageRequest } from './query.ts';
import type { Readable } from './readable.ts';

/** Stable identity and descriptive metadata of a definition, not an execution. */
export interface MachineMetadata {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
  readonly graph?: MachineGraph;
  readonly contract?: ClientContract;
}

/** Durable execution status is distinct from the native actor lifecycle. */
export type RunStatus = 'running' | 'waiting' | 'done' | 'error' | 'stopped';

/** One execution composes an actor; status comes from the run host, not actor.status. */
export interface RunClient<
  State,
  Event,
  Emitted extends { readonly type: string },
  Data,
  Queries = Record<string, never>,
  Commands = Record<string, never>,
> extends Omit<ActorClient<State, Event, Emitted, Data, Queries, Commands>, 'status'> {
  readonly id: string;
  readonly machineId: string;
  readonly status: Readable<RunStatus>;
  readonly actor: ActorClient<State, Event, Emitted, Data, Queries, Commands>;
}

/** Local composition; it never creates, resumes, or takes ownership of an execution. */
export const createRunClient = <
  State,
  Event,
  Emitted extends { readonly type: string },
  Data,
  Queries,
  Commands,
>(
  identity: {
    readonly id: string;
    readonly machineId: string;
    readonly status: Readable<RunStatus>;
  },
  actor: ActorClient<State, Event, Emitted, Data, Queries, Commands>,
): RunClient<State, Event, Emitted, Data, Queries, Commands> => ({
  ...identity,
  actor,
  snapshot: actor.snapshot,
  state: actor.state,
  data: actor.data,
  emitted: actor.emitted,
  queries: actor.queries,
  commands: actor.commands,
  send: (event) => actor.send(event),
  check: (event) => actor.check(event),
  resync: () => actor.resync(),
});

/** A bounded discovery capability. Implementations decide persistence and filtering. */
export interface RunCatalog<Run, Request extends PageRequest = PageRequest> {
  readonly get: (id: string) => Promise<Run | undefined>;
  readonly list: (request: Request) => Promise<Page<Run>>;
  readonly watch?: (request: Request) => Readable<Page<Run>>;
}

/** A machine is a DEFINITION with a run catalog, not the current run's state. */
export interface MachineClient<Input, Run, Request extends PageRequest = PageRequest> {
  readonly metadata: MachineMetadata;
  readonly runs: RunCatalog<Run, Request>;
  /** Optional explicit capability, absent for read-only definitions. */
  readonly start?: (input: Input) => Promise<Run>;
}

/** Optional discovery seam for a kit or transport; this package implements no registry. */
export interface ProjectClient<Machine, Run, Request extends PageRequest = PageRequest> {
  readonly id: string;
  readonly machines: Readonly<Record<string, Machine>>;
  readonly runs: RunCatalog<Run, Request>;
}
