import { describe, expect, test } from 'vite-plus/test';
import { ensureModuleHooks } from './module-hooks.ts';

describe('ensureModuleHooks', () => {
  test('registers hooks idempotently and leaves ordinary Node modules available', async () => {
    expect(ensureModuleHooks('project-one/.zedflow/cache')).toBeUndefined();
    expect(ensureModuleHooks('project-two/.zedflow/cache')).toBeUndefined();
    expect((await import('node:path')).join('a', 'b')).toBe('a/b');
  });
});
