import { expect, it } from 'vite-plus/test';
import { modelItem, nextModelChoice } from './models.ts';

it('keeps slashes inside an opaque model ID and ignores display metadata', () => {
  expect(modelItem({ provider: 'local', id: 'vendor/model', name: 'ignore' })).toEqual([
    { value: 'local/vendor/model', label: 'local/vendor/model' },
  ]);
});

it.each([
  null,
  {},
  { provider: '/', id: 'name' },
  { provider: 'local', id: '' },
  { provider: 'local', id: 'two words' },
  { provider: 'local', id: 'one\u001b[0m' },
  { provider: 'local', id: 'reversed\u202e' },
])('drops ambiguous catalog identifiers: %j', (value) => {
  expect(modelItem(value)).toEqual([]);
});

it('cycles available models like Pi including empty lists and unauthenticated current models', () => {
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
