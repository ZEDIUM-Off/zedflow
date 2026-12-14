import { expect, test } from 'vite-plus/test';
import { describe as describeProduct, distribution } from './manifest.ts';

test('keeps distribution, component and protocol versions separate', () => {
  const info = describeProduct(process.cwd(), '0.2.0', true);
  expect(info.channel).toBe('dev');
  expect(info.packages).toHaveProperty('@zf/distribution');
  expect(info.protocols.zcp).toBe('0.2.0');
  expect(distribution.safeParse({ ...info, protocols: { zcp: '2' } }).success).toBe(false);
});
