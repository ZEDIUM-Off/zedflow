import { describe, expect, test } from 'vite-plus/test';
import { createDefaultPnpmRunner, parseScopeOption } from './context.ts';

describe('CLI command context helpers', () => {
  test('parses valid scopes and rejects invalid scopes', () => {
    expect(parseScopeOption(undefined, 'project')).toBe('project');
    expect(parseScopeOption(undefined, 'global')).toBe('global');
    expect(parseScopeOption('global', 'project')).toBe('global');
    expect(parseScopeOption('project', 'global')).toBe('project');
    expect(() => parseScopeOption('workspace', 'project')).toThrow(/Invalid scope/);
  });

  test('creates a default pnpm runner with run method', () => {
    const runner = createDefaultPnpmRunner();
    expect(typeof runner.run).toBe('function');
  });
});
