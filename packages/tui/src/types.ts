import type { ActorStatus, PublicEvent, RunView } from '@zf/client';
import type { Terminal } from '@earendil-works/pi-tui';

/** Text-only contributions. Keys update a local entry; append supports transient deltas. */
export interface TuiBlock {
  readonly text: string;
  readonly format?: 'text' | 'markdown';
  readonly key?: string;
  readonly append?: boolean;
}

export interface TuiMatch {
  readonly machineId?: string;
  readonly contract?: { readonly id: string; readonly version: number };
  readonly state?: (state: unknown) => boolean;
  readonly actor?: ActorStatus;
  readonly tool?: string;
}

export interface TuiRenderer {
  /** End a transient segment without rewriting its existing scrollback entry. */
  readonly reset?: () => void;
  readonly view?: (view: RunView) => readonly TuiBlock[];
  readonly event?: (event: PublicEvent, view: RunView) => readonly TuiBlock[];
  readonly submit?: (text: string, view: RunView) => PublicEvent | undefined;
}

/** Trusted application code only, supplied locally. Contract metadata is never loaded as code. */
export interface TuiExtension {
  readonly id: string;
  readonly match?: TuiMatch;
  readonly create: () => TuiRenderer;
}

export interface TuiOptions {
  readonly terminal?: Terminal;
  /** Aborting detaches the observer; it does not cancel or stop execution. */
  readonly signal?: AbortSignal;
  /** Local extensions precede the built-in agent extension. An empty array keeps the agent. */
  readonly extensions?: readonly TuiExtension[];
}
