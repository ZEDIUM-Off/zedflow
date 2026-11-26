import { describe, expect, test } from 'vite-plus/test';
import { HistoryElement } from './history-element.ts';
import { createEmptyRequestDraft } from './request-element.ts';

describe('HistoryElement', () => {
  test('appends messages immutably and skips empty lists', () => {
    const element = new HistoryElement([{ role: 'user', content: 'Hi', timestamp: 1 }], 'turns');
    const draft = element.render(createEmptyRequestDraft());
    expect(element.id).toBe('turns');
    expect(element.section).toBe('messages');
    expect(draft.messages).toHaveLength(1);

    const empty = new HistoryElement([]);
    expect(empty.render(draft)).toBe(draft);
  });
});
