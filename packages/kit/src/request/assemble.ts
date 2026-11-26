import { estimateMessageChars } from './compaction.ts';
import type { AssembledRequest, RequestProvenance } from './pi-primitives.ts';
import {
  createEmptyRequestDraft,
  type RequestDraft,
  type RequestElement,
} from './request-element.ts';

const measureDraft = (
  draft: RequestDraft,
  section: RequestElement['section'],
): { readonly chars: number; readonly itemCount: number } => {
  if (section === 'messages') {
    const chars = draft.messages.reduce((sum, msg) => sum + estimateMessageChars(msg), 0);
    return { chars, itemCount: draft.messages.length };
  }
  if (section === 'tools') {
    const chars = draft.tools.reduce(
      (sum, tool) =>
        sum + tool.name.length + tool.description.length + JSON.stringify(tool.parameters).length,
      0,
    );
    return { chars, itemCount: draft.tools.length };
  }
  const chars = draft.systemSections.reduce((sum, block) => sum + block.length, 0);
  return { chars, itemCount: draft.systemSections.length };
};

export class RequestAssembler {
  readonly #elements: RequestElement[];

  public constructor(elements: readonly RequestElement[] = []) {
    this.#elements = [...elements];
  }

  public get elements(): readonly RequestElement[] {
    return [...this.#elements];
  }

  public use(element: RequestElement): this {
    this.#elements.push(element);
    return this;
  }

  public assemble(extraElements: readonly RequestElement[] = []): AssembledRequest {
    const pipeline = [...this.#elements, ...extraElements];
    let draft = createEmptyRequestDraft();
    const provenance: RequestProvenance[] = [];
    for (const element of pipeline) {
      const before = measureDraft(draft, element.section);
      draft = element.render(draft);
      const after = measureDraft(draft, element.section);
      provenance.push({
        elementId: element.id,
        section: element.section,
        chars: Math.max(0, after.chars - before.chars),
        itemCount: Math.max(0, after.itemCount - before.itemCount),
      });
    }
    return {
      systemPrompt: draft.systemSections.filter((block) => block.length > 0).join('\n\n'),
      messages: [...draft.messages],
      tools: [...draft.tools],
      provenance,
    };
  }
}
