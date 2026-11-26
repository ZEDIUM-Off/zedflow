import { describe, expect, test } from 'vite-plus/test';
import { applyListModifiers, mergeRecords } from './merge.ts';

describe('resolve/merge', () => {
  test('applies +name and -name modifiers to string lists', () => {
    expect(applyListModifiers(['read', 'bash', 'grep'], ['-bash', '+edit', '+read'])).toEqual([
      'read',
      'grep',
      'edit',
    ]);
  });

  test('deep merges plain objects and applies list modifiers on matching string arrays', () => {
    const merged = mergeRecords(
      { model: { provider: 'openai', id: 'a' }, tools: ['read', 'bash'] },
      { model: { id: 'b' }, tools: ['-bash', '+write'] },
    );
    expect(merged).toEqual({
      model: { provider: 'openai', id: 'b' },
      tools: ['read', 'write'],
    });
  });

  test('replaces string lists when incoming list contains plain entries', () => {
    const merged = mergeRecords({ tools: ['read', 'bash'] }, { tools: ['ls'] });
    expect(merged).toEqual({ tools: ['ls'] });
  });
});
