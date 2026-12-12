import type { ActorSnapshot, ActorSource, ActorStatus, CheckResult } from './actor-source.ts';
import { createEmittedEvents, type EmittedEvents } from './emitted.ts';
import { bindQueries, type QueryClients, type QueryDefinition } from './query.ts';
import type { Readable } from './readable.ts';
import { SnapshotFeed } from './snapshots.ts';

/** Typed event constructors only: calling a command does not send its event. */
export type CommandBuilders<Event> = Readonly<Record<string, (...args: never[]) => Event>>;

/** A readonly reactive view plus explicit send/check capabilities for one actor. */
export interface ActorClient<
  State,
  Event,
  Emitted extends { readonly type: string },
  Data,
  Queries = Record<string, never>,
  Commands = Record<string, never>,
> {
  readonly snapshot: Readable<ActorSnapshot<State, Data>>;
  readonly state: Readable<State>;
  readonly status: Readable<ActorStatus>;
  readonly data: Readable<Data>;
  readonly queries: Queries;
  readonly commands: Commands;
  readonly emitted: EmittedEvents<Emitted>;
  readonly send: (event: Event) => void | Promise<void>;
  readonly check: (event: Event) => CheckResult | Promise<CheckResult>;
  readonly resync: () => Promise<ActorSnapshot<State, Data>>;
}

/** Explicit local definitions. Transport adapters register names, not callback serialization. */
export interface ActorClientOptions<
  State,
  Event,
  Emitted extends { readonly type: string },
  Data,
  Definitions extends Record<string, QueryDefinition<ActorSnapshot<State, Data>, never, unknown>>,
  Commands extends CommandBuilders<Event>,
> {
  readonly source: ActorSource<State, Event, Emitted, Data>;
  readonly queries: Definitions;
  readonly commands: Commands;
}

/**
 * Creates a browser-safe client without starting or owning the actor.
 * All observers share lazy upstream subscriptions; release each subscription/stream to clean up.
 * Snapshot versions must increase for every public change. Values are readonly by contract.
 */
export const createActorClient = <
  State,
  Event,
  Emitted extends { readonly type: string } = never,
  Data = undefined,
  Definitions extends Record<string, QueryDefinition<ActorSnapshot<State, Data>, never, unknown>> =
    Record<string, never>,
  Commands extends CommandBuilders<Event> = Record<string, never>,
>(
  options: ActorClientOptions<State, Event, Emitted, Data, Definitions, Commands>,
): ActorClient<State, Event, Emitted, Data, QueryClients<Definitions>, Commands> => {
  const feed = new SnapshotFeed(options.source);
  return {
    snapshot: feed.value,
    state: feed.value.select((snapshot) => snapshot.state),
    status: feed.value.select((snapshot) => snapshot.status),
    data: feed.value.select((snapshot) => snapshot.data),
    queries: bindQueries(feed.value, options.queries),
    commands: options.commands,
    emitted: createEmittedEvents(
      (receive) => options.source.subscribeEmitted?.(receive) ?? (() => {}),
    ),
    send: (event) => options.source.send(event),
    check: (event) => options.source.check?.(event) ?? { status: 'unknown' },
    resync: feed.resync,
  };
};
