import { describe, expect, test } from 'vite-plus/test';
import { createDefaultGitRunner, createDefaultPnpmRunner, parseScopeOption } from './context.ts';

describe('CLI command context helpers', () => {
  test('parses valid scopes and rejects invalid scopes', () => {
    expect(parseScopeOption(undefined, 'project')).toBe('project');
    expect(parseScopeOption(undefined, 'global')).toBe('global');
    expect(parseScopeOption('global', 'project')).toBe('global');
    expect(parseScopeOption('project', 'global')).toBe('project');
    expect(() => parseScopeOption('workspace', 'project')).toThrow(/Invalid scope/);
  });

  test('creates default pnpm and git runners with run methods', () => {
    const pnpmRunner = createDefaultPnpmRunner();
    const gitRunner = createDefaultGitRunner();
    expect(typeof pnpmRunner.run).toBe('function');
    expect(typeof gitRunner.run).toBe('function');
  });
});
