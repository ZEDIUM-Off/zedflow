import {
  createActorClient,
  defineQuery,
  directActorSource,
  type ActorClient,
  type ActorSnapshot,
  type ActorSource,
  type Page,
  type QueryClients,
  type Unsubscribe,
} from '../../src/index.ts';

export interface Entry {
  readonly id: number;
  readonly category: 'note' | 'result';
  readonly text: string;
}

export type TranscriptEvent =
  | { readonly type: 'append'; readonly category: Entry['category']; readonly text: string }
  | { readonly type: 'close' };

export type TranscriptEmission =
  | { readonly type: 'entry'; readonly entry: Entry }
  | { readonly type: 'closed'; readonly count: number };

export interface NativeTranscript {
  readonly revision: number;
  readonly closed: boolean;
  readonly entries: readonly Entry[];
  readonly privateIndex: Map<number, string>;
}

export interface TranscriptData {
  readonly entries: readonly Entry[];
}

export type TranscriptSnapshot = ActorSnapshot<'open' | 'closed', TranscriptData>;

/** A functioning custom actor: immutable revisions, domain validation, and transient emissions. */
export class TranscriptActor {
  readonly #stateListeners = new Set<(value: NativeTranscript) => void>();
  readonly #eventListeners = new Set<(value: TranscriptEmission) => void>();
  #snapshot: NativeTranscript = {
    revision: 0,
    closed: false,
    entries: [],
    privateIndex: new Map(),
  };

  public get stateReaders(): number {
    return this.#stateListeners.size;
  }
  public get eventReaders(): number {
    return this.#eventListeners.size;
  }
  public getSnapshot = (): NativeTranscript => this.#snapshot;

  public subscribe = (
    receive: (snapshot: NativeTranscript) => void,
  ): { unsubscribe: Unsubscribe } => {
    this.#stateListeners.add(receive);
    receive(this.#snapshot);
    return {
      unsubscribe: () => {
        this.#stateListeners.delete(receive);
      },
    };
  };

  public onEmission = (receive: (event: TranscriptEmission) => void): Unsubscribe => {
    this.#eventListeners.add(receive);
    return () => {
      this.#eventListeners.delete(receive);
    };
  };

  public send = (event: TranscriptEvent): void => {
    if (this.#snapshot.closed) {
      throw new Error('Transcript is closed');
    }
    const entry: Entry = {
      id: this.#snapshot.entries.length,
      category: 'note',
      text: '',
      ...(event.type === 'append' ? { category: event.category, text: event.text } : {}),
    };
    this.#snapshot = {
      ...this.#snapshot,
      revision: this.#snapshot.revision + 1,
      closed: event.type === 'close',
      entries:
        event.type === 'append' ? [...this.#snapshot.entries, entry] : this.#snapshot.entries,
    };
    for (const receive of this.#stateListeners) {
      receive(this.#snapshot);
    }
    const emitted: TranscriptEmission =
      event.type === 'append'
        ? { type: 'entry', entry }
        : { type: 'closed', count: this.#snapshot.entries.length };
    for (const receive of this.#eventListeners) {
      receive(emitted);
    }
  };
}

export const transcriptSource = (
  actor: TranscriptActor,
): ActorSource<'open' | 'closed', TranscriptEvent, TranscriptEmission, TranscriptData> =>
  directActorSource(actor, {
    snapshot: (native): TranscriptSnapshot => ({
      version: native.revision,
      state: native.closed ? 'closed' : 'open',
      status: native.closed ? 'done' : 'active',
      data: { entries: native.entries },
    }),
    check: () =>
      actor.getSnapshot().closed
        ? {
            status: 'rejected',
            rejections: [{ source: 'transcript', reasons: [{ type: 'closed' }] }],
          }
        : { status: 'accepted' },
    emitted: actor.onEmission,
  });

interface EntriesRequest {
  readonly limit: number;
  readonly cursor?: string;
  readonly category?: Entry['category'];
}

const readEntries = (snapshot: TranscriptSnapshot, input: EntriesRequest): Page<Entry> => {
  const offset = Number(input.cursor ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error('Invalid cursor');
  }
  const filtered = snapshot.data.entries.filter(
    (entry) => !input.category || entry.category === input.category,
  );
  const items = filtered.slice(offset, offset + input.limit);
  return {
    items,
    ...(offset + items.length < filtered.length
      ? { nextCursor: String(offset + items.length) }
      : {}),
  };
};

const transcriptQueries = { entries: defineQuery({ maxLimit: 20, read: readEntries }) };
const transcriptCommands = {
  append: (text: string, category: Entry['category'] = 'note'): TranscriptEvent => ({
    type: 'append',
    text,
    category,
  }),
  close: (): TranscriptEvent => ({ type: 'close' }),
};

type TranscriptClient = ActorClient<
  'open' | 'closed',
  TranscriptEvent,
  TranscriptEmission,
  TranscriptData,
  QueryClients<typeof transcriptQueries>,
  typeof transcriptCommands
>;

export const transcriptClient = (actor: TranscriptActor): TranscriptClient =>
  createActorClient({
    source: transcriptSource(actor),
    commands: transcriptCommands,
    queries: transcriptQueries,
  });
