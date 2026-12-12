import { describe, expect, test } from 'vite-plus/test';
import { createCommandHandlers } from './registry.ts';

describe('createCommandHandlers', () => {
  test('registers all top-level CLI command groups', () => {
    const handlers = createCommandHandlers();
    expect(Object.keys(handlers).sort()).toEqual([
      'auth',
      'config',
      'docs',
      'machines',
      'models',
      'projects',
      'run',
      'runs',
      'serv',
      'serve',
      'tui',
    ]);
  });
});
