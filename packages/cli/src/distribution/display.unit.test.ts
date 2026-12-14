import { expect, test } from 'vite-plus/test';
import { display } from './display.ts';

test('marks only the active version in human output', () => {
  expect(
    display([
      { id: '0.3.0', active: true, channel: 'release' },
      { id: 'local', active: false, channel: 'dev' },
    ]).split('\n'),
  ).toEqual([
    expect.stringMatching(/^\* 0.3.0 +release$/),
    expect.stringMatching(/^  local +dev$/),
  ]);
  expect(display({ available: false })).toContain('false');
  expect(display([])).toContain('No matching');
});
