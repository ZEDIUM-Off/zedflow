import type { RequestMessage } from './pi-primitives.ts';
import type { RequestDraft, RequestElement } from './request-element.ts';

export class HistoryElement implements RequestElement {
  public readonly id: string;
  public readonly section = 'messages' as const;
  readonly #messages: readonly RequestMessage[];

  public constructor(messages: readonly RequestMessage[], id = 'history') {
    this.id = id;
    this.#messages = [...messages];
  }

  public readonly render = (draft: RequestDraft): RequestDraft => {
    if (this.#messages.length === 0) {
      return draft;
    }
    return {
      ...draft,
      messages: [...draft.messages, ...this.#messages],
    };
  };
}
