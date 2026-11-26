import { describe, expect, test } from 'vite-plus/test';
import { CustomSectionElement } from './custom-section-element.ts';
import { createEmptyRequestDraft } from './request-element.ts';

describe('CustomSectionElement', () => {
  test('renders markdown section with generated id and ignores empty body', () => {
    const element = new CustomSectionElement('Project Notes', 'Use pnpm.');
    expect(element.id).toBe('custom:project-notes');
    expect(element.section).toBe('custom');
    const draft = element.render(createEmptyRequestDraft());
    expect(draft.systemSections).toEqual(['## Project Notes\nUse pnpm.']);

    const blank = new CustomSectionElement('Empty', '   ', 'custom:empty');
    expect(blank.render(draft)).toBe(draft);
  });
});
