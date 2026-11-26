import { describe, expect, test } from 'vite-plus/test';
import { createEmptyRequestDraft } from './request-element.ts';
import { SystemPromptElement } from './system-prompt-element.ts';

describe('SystemPromptElement', () => {
  test('appends trimmed non-empty system prompt and ignores blank prompts', () => {
    const element = new SystemPromptElement('  Be helpful.  ', 'base-system');
    const draft = element.render(createEmptyRequestDraft());
    expect(element.id).toBe('base-system');
    expect(element.section).toBe('system');
    expect(draft.systemSections).toEqual(['Be helpful.']);

    const empty = new SystemPromptElement('   ');
    expect(empty.render(draft)).toBe(draft);
  });
});
