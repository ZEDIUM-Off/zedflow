import type {
  ActorClient,
  ActorSnapshot,
  ActorStatus,
  CheckResult,
  ClientDefinition,
  CommandBuilders,
  DirectActor,
  PublicEvent,
  PageRequest,
  QueryClients,
  QueryDefinition,
} from '@zf/client';
import type { z } from 'zod';
import type { ClientValue } from './immutable.ts';

export type EventSchemas = Readonly<Record<string, z.ZodType<PublicEvent>>>;
export type ClientEvent<Schemas extends EventSchemas> = z.output<Schemas[keyof Schemas]>;

/** A custom actor and a native XState actor use the same structural adapter. */
export interface ClientActor<Event> extends DirectActor<unknown, Event> {
  readonly check?: (event: Event) => CheckResult;
  readonly on?: (
    type: '*',
    listener: (event: unknown) => void,
  ) => { readonly unsubscribe: () => void };
}

export interface DefineActorClientInput<
  Native,
  State,
  Data extends Readonly<Record<string, unknown>>,
  Schemas extends EventSchemas,
  Emitted extends PublicEvent,
  Queries extends Record<string, QueryDefinition<never, PageRequest, unknown>>,
  Commands extends CommandBuilders<ClientEvent<Schemas>>,
> {
  readonly id: string;
  readonly version: number;
  /** Parses live and persisted snapshots identically; never blindly casts unknown context. */
  readonly snapshot: z.ZodType<Native>;
  readonly state: (snapshot: Native) => State;
  readonly status: (snapshot: Native) => ActorStatus;
  readonly project: (snapshot: Native) => Data;
  /** Each schema describes the WHOLE event, including its literal type. */
  readonly events: Schemas;
  readonly input?: z.ZodType<Readonly<Record<string, unknown>>>;
  readonly emitted?: (event: unknown) => Emitted | undefined;
  readonly queries?: Queries &
    NoInfer<
      Record<
        string,
        QueryDefinition<ActorSnapshot<ClientValue<State>, ClientValue<Data>>, PageRequest, unknown>
      >
    >;
  readonly commands?: Commands;
}

export interface ActorClientDefinition<
  State,
  Data extends Readonly<Record<string, unknown>>,
  Event extends PublicEvent,
  Emitted extends PublicEvent,
  Queries,
  Commands,
> extends ClientDefinition {
  readonly project: (snapshot: unknown) => ClientValue<Data>;
  readonly parseEvent: (input: unknown) => Event;
  readonly connect: (
    actor: ClientActor<Event>,
  ) => ActorClient<
    ClientValue<State>,
    Event,
    Emitted,
    ClientValue<Data>,
    QueryClients<Queries>,
    Commands
  >;
}

export interface DefineActorClient {
  <
    Native,
    State,
    Data extends Readonly<Record<string, unknown>>,
    Schemas extends EventSchemas,
    Emitted extends PublicEvent = never,
    Queries extends Record<string, QueryDefinition<never, PageRequest, unknown>> = Record<
      string,
      never
    >,
    Commands extends CommandBuilders<ClientEvent<Schemas>> = Record<string, never>,
  >(
    input: DefineActorClientInput<Native, State, Data, Schemas, Emitted, Queries, Commands>,
  ): ActorClientDefinition<State, Data, ClientEvent<Schemas>, Emitted, Queries, Commands>;
}
