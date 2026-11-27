import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { canonicalPackageKey, parsePackageSource } from './source-parser.ts';

describe('source-parser', () => {
  test('parses npm: prefixed and bare npm package specs', () => {
    expect(parsePackageSource('npm:@acme/flow@1.2.0')).toEqual({
      type: 'npm',
      raw: 'npm:@acme/flow@1.2.0',
      spec: '@acme/flow@1.2.0',
      name: '@acme/flow',
      version: '1.2.0',
      pinned: true,
    });

    expect(parsePackageSource('npm:zf-flow')).toEqual({
      type: 'npm',
      raw: 'npm:zf-flow',
      spec: 'zf-flow',
      name: 'zf-flow',
      pinned: false,
    });

    expect(parsePackageSource('@acme/flow@^2.0.0')).toEqual({
      type: 'npm',
      raw: '@acme/flow@^2.0.0',
      spec: '@acme/flow@^2.0.0',
      name: '@acme/flow',
      version: '^2.0.0',
      pinned: true,
    });

    expect(parsePackageSource('zf-flow')).toEqual({
      type: 'npm',
      raw: 'zf-flow',
      spec: 'zf-flow',
      name: 'zf-flow',
      pinned: false,
    });
  });

  test('parses git:, URL, SCP, and shorthand git specs', () => {
    expect(parsePackageSource('git:github.com/acme/my-machine@v1.0.0')).toEqual({
      type: 'git',
      raw: 'git:github.com/acme/my-machine@v1.0.0',
      cloneUrl: 'https://github.com/acme/my-machine',
      host: 'github.com',
      maintainer: 'acme',
      repo: 'my-machine',
      path: 'acme/my-machine',
      ref: 'v1.0.0',
      pinned: true,
    });

    expect(parsePackageSource('git://github.com/acme/flow.git')).toMatchObject({
      type: 'git',
      cloneUrl: 'git://github.com/acme/flow.git',
      host: 'github.com',
      path: 'acme/flow',
      pinned: false,
    });

    expect(parsePackageSource('github.com/acme/flow@v1.0.0')).toMatchObject({
      type: 'git',
      cloneUrl: 'https://github.com/acme/flow',
      host: 'github.com',
      maintainer: 'acme',
      repo: 'flow',
      ref: 'v1.0.0',
      pinned: true,
    });

    expect(parsePackageSource('git@gitlab.com:group/sub/repo.git')).toMatchObject({
      type: 'git',
      cloneUrl: 'git@gitlab.com:group/sub/repo.git',
      host: 'gitlab.com',
      maintainer: 'group',
      repo: 'repo',
      path: 'group/sub/repo',
      pinned: false,
    });
  });

  test('parses local paths including relative, absolute, and home-prefixed paths', () => {
    expect(parsePackageSource('./local-pkg')).toEqual({
      type: 'local',
      raw: './local-pkg',
      path: './local-pkg',
    });
    expect(parsePackageSource('../shared-pkg')).toEqual({
      type: 'local',
      raw: '../shared-pkg',
      path: '../shared-pkg',
    });
    expect(parsePackageSource('/opt/zf/pkg')).toEqual({
      type: 'local',
      raw: '/opt/zf/pkg',
      path: '/opt/zf/pkg',
    });
    expect(parsePackageSource('~/my-pkg')).toEqual({
      type: 'local',
      raw: '~/my-pkg',
      path: join(homedir(), 'my-pkg'),
    });
    expect(parsePackageSource('.')).toEqual({ type: 'local', raw: '.', path: '.' });
  });

  test('computes canonical keys across npm, git, and local package sources', () => {
    expect(canonicalPackageKey(parsePackageSource('npm:@acme/flow@1.2.0'))).toBe('npm:@acme/flow');
    expect(canonicalPackageKey(parsePackageSource('@acme/flow'))).toBe('npm:@acme/flow');
    expect(canonicalPackageKey(parsePackageSource('git@github.com:acme/flow.git@v1.0.0'))).toBe(
      'git:github.com/acme/flow',
    );
    expect(canonicalPackageKey(parsePackageSource('https://github.com/acme/flow@main'))).toBe(
      'git:github.com/acme/flow',
    );
    expect(canonicalPackageKey(parsePackageSource('./pkg'), '/tmp/workspace')).toBe(
      `local:${resolve('/tmp/workspace', './pkg')}`,
    );
  });

  test('rejects empty or invalid package specs', () => {
    const invalid = [
      '',
      '   ',
      'npm:',
      'npm:@acme',
      'npm:bad-pkg@',
      'npm:UPPERCASE',
      'git:/github.com/acme/repo',
      'https://github.com/acme/../escape',
      './bad\0path',
      'not valid spaces',
    ];
    for (const raw of invalid) {
      expect(() => parsePackageSource(raw)).toThrow();
    }
  });
});
