import type { ActorStatus, PublicEvent, RunView } from '@zf/client';
import type { Component, Terminal } from '@earendil-works/pi-tui';

/** Local transcript contributions. Keys update a local entry; append supports transient deltas. */
export interface TuiBlock {
  readonly text: string;
  readonly format?: 'text' | 'markdown' | 'user' | 'assistant' | 'code';
  readonly streaming?: boolean;
  readonly execution?: { readonly ok: boolean; readonly durationMs: number };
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

export interface TuiPanel extends Component {
  readonly dispose?: () => void;
}

export interface PanelControls {
  readonly view: () => RunView;
  readonly send: (event: PublicEvent) => Promise<void>;
  readonly requestRender: () => void;
  readonly close: () => void;
}

export interface TuiRenderer {
  /** Open with /panel <extension-id>. Escape restores the editor. */
  readonly panel?: (controls: PanelControls) => TuiPanel;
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
  /** Local display label only; no filesystem access follows from a host projection. */
  readonly location?: string;
  readonly initialPrompt?: string;
  /** Aborting detaches the observer; it does not cancel or stop execution. */
  readonly signal?: AbortSignal;
  /** Local extensions precede the built-in agent extension. An empty array keeps the agent. */
  readonly extensions?: readonly TuiExtension[];
}
