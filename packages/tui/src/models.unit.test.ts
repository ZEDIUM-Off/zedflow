import { expect, it } from 'vite-plus/test';
import { modelItem } from './models.ts';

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
