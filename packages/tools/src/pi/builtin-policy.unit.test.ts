import { describe, expect, test } from 'vite-plus/test';
import {
  getBuiltinToolReplayPolicy,
  getPresetToolNames,
  isBuiltinToolName,
  listBuiltinToolNames,
} from './builtin-policy.ts';

describe('builtin-policy', () => {
  test('lists all 7 builtin tool names as a fresh copy', () => {
    const names = listBuiltinToolNames();
    expect(names).toEqual(['read', 'edit', 'write', 'bash', 'grep', 'find', 'ls']);
    expect(isBuiltinToolName('read')).toBe(true);
    expect(isBuiltinToolName('ls')).toBe(true);
    expect(isBuiltinToolName('custom_tool')).toBe(false);
  });

  test('classifies readonly builtin tools as safe for replay and mutating or unknown tools as unsafe', () => {
    expect(getBuiltinToolReplayPolicy('read')).toBe('safe');
    expect(getBuiltinToolReplayPolicy('grep')).toBe('safe');
    expect(getBuiltinToolReplayPolicy('find')).toBe('safe');
    expect(getBuiltinToolReplayPolicy('ls')).toBe('safe');
    expect(getBuiltinToolReplayPolicy('bash')).toBe('unsafe');
    expect(getBuiltinToolReplayPolicy('edit')).toBe('unsafe');
    expect(getBuiltinToolReplayPolicy('write')).toBe('unsafe');
    expect(getBuiltinToolReplayPolicy('unknown_tool')).toBe('unsafe');
  });

  test('expands builtin preset names for coding, readonly, and all', () => {
    expect(getPresetToolNames('coding')).toEqual(['read', 'bash', 'edit', 'write']);
    expect(getPresetToolNames('readonly')).toEqual(['read', 'grep', 'find', 'ls']);
    expect(getPresetToolNames('all')).toEqual([
      'read',
      'edit',
      'write',
      'bash',
      'grep',
      'find',
      'ls',
    ]);
  });
});
