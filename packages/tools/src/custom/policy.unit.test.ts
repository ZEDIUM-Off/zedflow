import { describe, expect, test } from 'vite-plus/test';
import { selectToolsByPolicy } from './policy.ts';

const ALL_AVAILABLE = [
  'read',
  'bash',
  'edit',
  'write',
  'grep',
  'find',
  'ls',
  'myTool',
  'trace_read',
];

describe('selectToolsByPolicy', () => {
  test('returns empty list when selectors are empty', () => {
    expect(selectToolsByPolicy(ALL_AVAILABLE, [])).toEqual([]);
  });

  test('expands coding, readonly, and all presets against available tools', () => {
    expect(selectToolsByPolicy(ALL_AVAILABLE, ['coding'])).toEqual([
      'read',
      'bash',
      'edit',
      'write',
    ]);
    expect(selectToolsByPolicy(ALL_AVAILABLE, ['readonly'])).toEqual([
      'read',
      'grep',
      'find',
      'ls',
    ]);
    expect(selectToolsByPolicy(ALL_AVAILABLE, ['all'])).toEqual(ALL_AVAILABLE);
  });

  test('combines presets with +name and -name modifiers', () => {
    expect(selectToolsByPolicy(ALL_AVAILABLE, ['coding', '-bash', '+myTool'])).toEqual([
      'read',
      'edit',
      'write',
      'myTool',
    ]);
  });

  test('supports modifier-only selectors relative to available tools', () => {
    expect(selectToolsByPolicy(['read', 'bash', 'edit'], ['-bash'])).toEqual(['read', 'edit']);
    expect(selectToolsByPolicy(ALL_AVAILABLE, ['-coding', '-trace_read'])).toEqual([
      'grep',
      'find',
      'ls',
      'myTool',
    ]);
  });

  test('filters out unknown names and deduplicates repeated entries', () => {
    expect(selectToolsByPolicy(ALL_AVAILABLE, ['read', 'read', 'missing', '+alsoMissing'])).toEqual(
      ['read'],
    );
  });
});
