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

it('wraps forward to the first provider without conflating equal model IDs', () => {
  const choices = ['local/vendor/chat', 'other/fast', 'remote/vendor/chat'];
  expect(nextModelChoice(choices, 'remote/vendor/chat', 1)).toBe('local/vendor/chat');
});

it('ignores a repeated first choice on a later page when cycling in either direction', () => {
  const choices = ['p/first', 'p/middle', 'p/first', 'p/last'];
  expect(nextModelChoice(choices, 'p/middle', 1)).toBe('p/last');
  expect(nextModelChoice(choices, 'p/last', -1)).toBe('p/middle');
});
