import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  applyManifestFilter,
  assertContainedPath,
  matchesManifestPattern,
} from './manifest-filter.ts';

describe('manifest-filter', () => {
  test('assertContainedPath accepts paths inside root and rejects traversal', () => {
    const root = '/tmp/zedflow-pkg';
    expect(assertContainedPath(root, '.')).toBe(root);
    expect(assertContainedPath(root, './machines/reviewer')).toBe(join(root, 'machines/reviewer'));
    expect(() => assertContainedPath(root, '../escape')).toThrow(/escapes package root/);
    expect(() => assertContainedPath(root, '/etc/passwd')).toThrow(/escapes package root/);
    expect(() => assertContainedPath(root, './bad\0path')).toThrow(/Invalid package manifest path/);
  });

  test('matchesManifestPattern supports exact names, relative paths, and globs', () => {
    const root = '/tmp/zedflow-pkg';
    const manifest = join(root, 'machines/reviewer/machine.zf.json');

    expect(matchesManifestPattern(root, manifest, 'reviewer')).toBe(true);
    expect(matchesManifestPattern(root, manifest, './machines/reviewer')).toBe(true);
    expect(matchesManifestPattern(root, manifest, 'machines/reviewer/machine.zf.json')).toBe(true);
    expect(matchesManifestPattern(root, manifest, 'machines/*')).toBe(true);
    expect(matchesManifestPattern(root, manifest, 'machines/**')).toBe(true);
    expect(matchesManifestPattern(root, manifest, 'other')).toBe(false);
  });

  test('applyManifestFilter supports empty disable, includes, and negation excludes', () => {
    const root = '/tmp/zedflow-pkg';
    const a = join(root, 'machines/alpha/machine.zf.json');
    const b = join(root, 'machines/beta/machine.zf.json');
    const c = join(root, 'machines/gamma/machine.zf.json');

    expect(applyManifestFilter(root, [b, a, a])).toEqual([a, b]);
    expect(applyManifestFilter(root, [a, b], [])).toEqual([]);
    expect(applyManifestFilter(root, [a, b, c], ['alpha', 'gamma'])).toEqual([a, c]);
    expect(applyManifestFilter(root, [a, b, c], ['!beta'])).toEqual([a, c]);
    expect(applyManifestFilter(root, [a, b, c], ['machines/*', '!machines/gamma'])).toEqual([a, b]);
  });
});
