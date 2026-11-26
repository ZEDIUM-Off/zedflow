import { describe, expect, test } from 'vite-plus/test';
import { createCommandHandlers } from './registry.ts';

describe('createCommandHandlers', () => {
  test('registers all seven top-level CLI command groups', () => {
    const handlers = createCommandHandlers();
    expect(Object.keys(handlers).sort()).toEqual([
      'auth',
      'config',
      'machines',
      'models',
      'packages',
      'run',
      'tools',
    ]);
  });
});
