import type { RequestDraft, RequestElement } from './request-element.ts';

export class SystemPromptElement implements RequestElement {
  public readonly id: string;
  public readonly section = 'system' as const;
  readonly #prompt: string;

  public constructor(prompt: string, id = 'system-prompt') {
    this.id = id;
    this.#prompt = prompt.trim();
  }

  public readonly render = (draft: RequestDraft): RequestDraft => {
    if (this.#prompt.length === 0) {
      return draft;
    }
    return {
      ...draft,
      systemSections: [...draft.systemSections, this.#prompt],
    };
  };
}
