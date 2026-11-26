import type { RequestDraft, RequestElement } from './request-element.ts';

export class CustomSectionElement implements RequestElement {
  public readonly id: string;
  public readonly section = 'custom' as const;
  readonly #heading: string;
  readonly #body: string;

  public constructor(heading: string, body: string, id?: string) {
    this.#heading = heading.trim();
    this.#body = body.trim();
    this.id = id ?? `custom:${this.#heading.toLowerCase().replaceAll(/\s+/g, '-')}`;
  }

  public readonly render = (draft: RequestDraft): RequestDraft => {
    if (this.#body.length === 0) {
      return draft;
    }
    const formatted = this.#heading.length > 0 ? `## ${this.#heading}\n${this.#body}` : this.#body;
    return {
      ...draft,
      systemSections: [...draft.systemSections, formatted],
    };
  };
}
