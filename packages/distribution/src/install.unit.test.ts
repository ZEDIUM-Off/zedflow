import { expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import { linkCheckout } from './install.ts';
import { Registry } from './registry.ts';

test('refuses to link a package that is not the Zedflow checkout', () => {
  const directory = join(process.cwd(), 'packages/distribution');
  const registry = new Registry(directory);
  expect(() => linkCheckout(registry, directory)).toThrow();
  expect(registry.ids()).toEqual([]);
});
