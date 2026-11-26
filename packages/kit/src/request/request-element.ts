import type { RequestMessage, RequestSection, RequestToolSpec } from './pi-primitives.ts';

export interface RequestDraft {
  readonly systemSections: readonly string[];
  readonly messages: readonly RequestMessage[];
  readonly tools: readonly RequestToolSpec[];
}

export interface RequestElement {
  readonly id: string;
  readonly section: RequestSection;
  readonly render: (draft: RequestDraft) => RequestDraft;
}

export const createEmptyRequestDraft = (): RequestDraft => ({
  systemSections: [],
  messages: [],
  tools: [],
});
