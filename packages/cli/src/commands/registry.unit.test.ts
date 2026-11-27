import { describe, expect, test } from 'vite-plus/test';
import { createCommandHandlers } from './registry.ts';

describe('createCommandHandlers', () => {
  test('registers all eight top-level CLI command groups', () => {
    const handlers = createCommandHandlers();
    expect(Object.keys(handlers).sort()).toEqual([
      'auth',
      'config',
      'machines',
      'models',
      'packages',
      'run',
      'runs',
      'tools',
    ]);
  });
});
