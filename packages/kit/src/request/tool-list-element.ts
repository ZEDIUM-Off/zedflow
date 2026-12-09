import type { ZedflowTool } from '@zf/tools';
import type { RequestToolSpec } from './pi-primitives.ts';
import type { RequestDraft, RequestElement } from './request-element.ts';

export type ToolSpecSource = ZedflowTool;

const normalizeToolSpec = (tool: ZedflowTool): RequestToolSpec => ({
  name: tool.name,
  description: tool.description,
  parameters: { ...tool.inputSchema },
});

export class ToolListElement implements RequestElement {
  public readonly id: string;
  public readonly section = 'tools' as const;
  readonly #tools: readonly RequestToolSpec[];

  public constructor(tools: readonly ToolSpecSource[], id = 'tool-list') {
    this.id = id;
    this.#tools = tools.map((tool) => normalizeToolSpec(tool));
  }

  public readonly render = (draft: RequestDraft): RequestDraft => {
    if (this.#tools.length === 0) {
      return draft;
    }
    const existing = new Set(draft.tools.map((tool) => tool.name));
    const additions = this.#tools.filter((tool) => !existing.has(tool.name));
    return {
      ...draft,
      tools: [...draft.tools, ...additions],
    };
  };
}
