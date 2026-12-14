import { expect, test } from 'vite-plus/test';
import { channelOf, compare, select, version } from './versions.ts';

test('sorts the supported SemVer stages and counters numerically', () => {
  const ordered = [
    '0.2.9',
    '0.2.10',
    '0.3.0-dev.1',
    '0.3.0-alpha.1',
    '0.3.0-beta.2',
    '0.3.0-beta.10',
    '0.3.0-rc.1',
    '0.3.0',
    '0.10.0',
  ];
  expect(ordered.toReversed().sort(compare)).toEqual(ordered);
  expect(select(ordered, 'release')).toBe('0.10.0');
  expect(select(ordered, 'preview')).toBe('0.3.0-rc.1');
  expect(select(ordered, 'dev')).toBe('0.3.0-dev.1');
  expect(select(ordered, '0.2.10')).toBe('0.2.10');
  expect(() => select(['0.3.0-beta.1'], 'release')).toThrow('No matching');
  expect(channelOf('0.3.0-beta.1')).toBe('preview');
});
test.each(['v0.3.0', '0.2', '2', '0.03.1', '0.0.0-rc.01', '../../x', '0.3.0/../x', '1.2.3-beta'])(
  'rejects invalid distribution id %s',
  (id) => {
    expect(version.safeParse(id).success).toBe(false);
  },
);
