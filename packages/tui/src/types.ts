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

export interface TuiAuthProviderStatus {
  readonly kind: 'configured' | 'unresolved';
  readonly type?: 'oauth' | 'api_key';
  readonly source?: string;
}

export interface TuiAuthProvider {
  readonly id: string;
  readonly name: string;
  readonly loginLabel?: string;
  readonly signedInLabel?: string;
  readonly isSubscription?: boolean;
  readonly status?: TuiAuthProviderStatus;
}

export interface TuiAuthSelectOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

export type TuiAuthPrompt = { readonly signal?: AbortSignal } & (
  | { readonly type: 'text'; readonly message: string; readonly placeholder?: string }
  | { readonly type: 'secret'; readonly message: string; readonly placeholder?: string }
  | { readonly type: 'manual_code'; readonly message: string; readonly placeholder?: string }
  | {
      readonly type: 'select';
      readonly message: string;
      readonly options: readonly TuiAuthSelectOption[];
    }
);

export interface TuiAuthInfoLink {
  readonly url: string;
  readonly label?: string;
}

export type TuiAuthEvent =
  | { readonly type: 'info'; readonly message: string; readonly links?: readonly TuiAuthInfoLink[] }
  | { readonly type: 'auth_url'; readonly url: string; readonly instructions?: string }
  | {
      readonly type: 'device_code';
      readonly userCode: string;
      readonly verificationUri: string;
      readonly openBrowserOnConfirm?: boolean;
      readonly copyCodeOnConfirm?: boolean;
      readonly intervalSeconds?: number;
      readonly expiresInSeconds?: number;
    }
  | { readonly type: 'progress'; readonly message: string };

export interface TuiAuthInteraction {
  readonly signal: AbortSignal;
  readonly notify: (event: TuiAuthEvent) => void;
  readonly prompt: (prompt: TuiAuthPrompt) => Promise<string>;
}

/** Trusted local OAuth login capability injected by the CLI for local agent sessions only. */
export interface TuiAuthCapability {
  readonly listProviders: (signal?: AbortSignal) => Promise<readonly TuiAuthProvider[]>;
  readonly login: (providerId: string, interaction: TuiAuthInteraction) => Promise<void>;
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
  /** Trusted local OAuth login capability for local agent sessions only. Never exposed over ZCP. */
  readonly auth?: TuiAuthCapability;
}
