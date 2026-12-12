import type { PublicEvent, RunQuery } from './endpoint.ts';
import type { Page } from './query.ts';

/** Portable metadata. Executable projections and validators stay with the trusted host. */
export interface ClientContract {
  readonly id: string;
  readonly version: number;
  readonly events: Readonly<Record<string, unknown>>;
  readonly queries: readonly string[];
}

/** A definition accepts only its own inputs and projects only its chosen data. */
export interface ClientDefinition {
  readonly contract: ClientContract;
  readonly project: (snapshot: unknown) => Readonly<Record<string, unknown>>;
  readonly parseEvent: (input: unknown) => PublicEvent;
  readonly parseInput?: (input: unknown) => Readonly<Record<string, unknown>>;
  readonly query?: (snapshot: unknown, query: RunQuery) => Page<unknown>;
  readonly emitted?: (event: unknown) => PublicEvent | undefined;
}
