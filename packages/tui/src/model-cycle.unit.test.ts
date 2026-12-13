import { expect, it } from 'vite-plus/test';
import { nextModelChoice } from './model-cycle.ts';

it('cycles available models like Pi including empty lists and absent current selections', () => {
  expect(nextModelChoice([], 'anthropic/default', 1)).toBeUndefined();
  expect(nextModelChoice([], 'anthropic/default', -1)).toBeUndefined();
  expect(nextModelChoice(['openai/a'], 'anthropic/default', 1)).toBe('openai/a');
  expect(nextModelChoice(['openai/a'], 'anthropic/default', -1)).toBe('openai/a');
  expect(nextModelChoice(['openai/a'], 'openai/a', 1)).toBeUndefined();
  expect(nextModelChoice(['openai/a', 'openai/b'], 'anthropic/default', 1)).toBe('openai/a');
  expect(nextModelChoice(['openai/a', 'openai/b'], 'anthropic/default', -1)).toBe('openai/b');
  expect(nextModelChoice(['openai/a', 'openai/b', 'openai/c'], 'openai/a', -1)).toBe('openai/c');
  expect(nextModelChoice(['openai/a', 'openai/a', 'openai/b'], 'openai/a', 1)).toBe('openai/b');
});
