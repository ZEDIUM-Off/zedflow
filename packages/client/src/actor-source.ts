import type { Unsubscribe } from './readable.ts';

/** JSON-compatible values for adapters that cross a serialization boundary. */
export type PortableValue =
  | null
  | boolean
  | number
  | string
  | readonly PortableValue[]
  | {
      readonly [key: string]: PortableValue;
    };

/** An actor's execution lifecycle, independent of its domain state. */
export type ActorStatus = 'active' | 'done' | 'error' | 'stopped';

/** Explicit public projection; data is not an implicit copy of native actor context. */
export interface ActorSnapshot<State, Data> {
  /** Monotonically increasing safe integer within this actor's lifetime. */
  readonly version: number;
  readonly state: State;
  readonly status: ActorStatus;
  readonly data: Data;
}

/** Structural native rejection metadata; adapters retain reasons without flattening them. */
export interface CheckRejection<
  Reason extends { readonly type: string } = { readonly type: string },
> {
  readonly source: string;
  readonly reasons: readonly [Reason, ...Reason[]];
}

/** Native transition semantics plus unknown when no check capability exists. Advisory only. */
export type CheckResult<Reason extends { readonly type: string } = { readonly type: string }> =
  | { readonly status: 'accepted' }
  | { readonly status: 'unhandled' }
  | { readonly status: 'unknown' }
  | {
      readonly status: 'rejected' | 'partial';
      readonly rejections: readonly [CheckRejection<Reason>, ...CheckRejection<Reason>[]];
    };

/** Structural protocol shared by local projections and transport adapters. */
export interface ActorSource<State, Event, Emitted, Data> {
  readonly getSnapshot: () => ActorSnapshot<State, Data>;
  /** May emit an initial snapshot. Must return a disposer; must not own actor lifetime. */
  readonly subscribe: (listener: (snapshot: ActorSnapshot<State, Data>) => void) => Unsubscribe;
  readonly send: (event: Event) => void | Promise<void>;
  readonly check?: (event: Event) => CheckResult | Promise<CheckResult>;
  readonly subscribeEmitted?: (listener: (event: Emitted) => void) => Unsubscribe;
  /** Refreshes authoritative state after a gap; stale responses never roll state back. */
  readonly resync?: () => ActorSnapshot<State, Data> | Promise<ActorSnapshot<State, Data>>;
}

/** A custom actor needs no runtime inheritance or package dependency. */
export interface DirectActor<NativeSnapshot, Event> {
  readonly getSnapshot: () => NativeSnapshot;
  readonly subscribe: (
    listener: (snapshot: NativeSnapshot) => void,
  ) => Unsubscribe | { readonly unsubscribe: Unsubscribe };
  readonly send: (event: Event) => void | Promise<void>;
}

/** All public data is chosen explicitly; rich native snapshots stay local by default. */
export interface DirectProjection<NativeSnapshot, State, Event, Emitted, Data> {
  readonly snapshot: (native: NativeSnapshot) => ActorSnapshot<State, Data>;
  readonly check?: (event: Event) => CheckResult | Promise<CheckResult>;
  readonly emitted?: (listener: (event: Emitted) => void) => Unsubscribe;
}

/** Adapts a real custom actor without starting, stopping, or exposing its native snapshot. */
export const directActorSource = <NativeSnapshot, State, Event, Emitted = never, Data = undefined>(
  actor: DirectActor<NativeSnapshot, Event>,
  project: DirectProjection<NativeSnapshot, State, Event, Emitted, Data>,
): ActorSource<State, Event, Emitted, Data> => ({
  getSnapshot: () => project.snapshot(actor.getSnapshot()),
  subscribe: (receive) => {
    const subscription = actor.subscribe((snapshot) => receive(project.snapshot(snapshot)));
    return typeof subscription === 'function' ? subscription : () => subscription.unsubscribe();
  },
  send: (event) => actor.send(event),
  ...(project.check ? { check: project.check } : {}),
  ...(project.emitted ? { subscribeEmitted: project.emitted } : {}),
});
