import { describe, expect, test } from 'vite-plus/test';
import { createEmptyRequestDraft } from './request-element.ts';

describe('createEmptyRequestDraft', () => {
  test('returns fresh empty sections, messages, and tools arrays', () => {
    const first = createEmptyRequestDraft();
    const second = createEmptyRequestDraft();
    expect(first).toEqual({ systemSections: [], messages: [], tools: [] });
    expect(first).not.toBe(second);
  });
});
