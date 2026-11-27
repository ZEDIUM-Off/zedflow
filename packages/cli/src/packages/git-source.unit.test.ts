import { describe, expect, test } from 'vite-plus/test';
import { isGitPackageInput, isGitShorthand, parseGitSource } from './git-source.ts';

describe('git-source', () => {
  test('parses HTTPS and SSH git URLs with @ref and nested groups', () => {
    expect(
      parseGitSource('https://github.com/acme/flow@v1.2.0', 'https://github.com/acme/flow@v1.2.0'),
    ).toEqual({
      type: 'git',
      raw: 'https://github.com/acme/flow@v1.2.0',
      cloneUrl: 'https://github.com/acme/flow',
      host: 'github.com',
      maintainer: 'acme',
      repo: 'flow',
      path: 'acme/flow',
      ref: 'v1.2.0',
      pinned: true,
    });

    expect(
      parseGitSource(
        'ssh://git@gitlab.com/group/sub/my-machine.git@main',
        'ssh://git@gitlab.com/group/sub/my-machine.git@main',
      ),
    ).toEqual({
      type: 'git',
      raw: 'ssh://git@gitlab.com/group/sub/my-machine.git@main',
      cloneUrl: 'ssh://git@gitlab.com/group/sub/my-machine.git',
      host: 'gitlab.com',
      maintainer: 'group',
      repo: 'my-machine',
      path: 'group/sub/my-machine',
      ref: 'main',
      pinned: true,
    });
  });

  test('parses git:// and http://localhost URLs', () => {
    expect(
      parseGitSource('git://github.com/acme/flow.git', 'git://github.com/acme/flow.git'),
    ).toEqual({
      type: 'git',
      raw: 'git://github.com/acme/flow.git',
      cloneUrl: 'git://github.com/acme/flow.git',
      host: 'github.com',
      maintainer: 'acme',
      repo: 'flow',
      path: 'acme/flow',
      pinned: false,
    });

    expect(
      parseGitSource('http://localhost:3000/team/flow@dev', 'http://localhost:3000/team/flow@dev'),
    ).toMatchObject({
      cloneUrl: 'http://localhost:3000/team/flow',
      host: 'localhost',
      maintainer: 'team',
      repo: 'flow',
      ref: 'dev',
      pinned: true,
    });
  });

  test('parses SCP-like and host shorthand git specs', () => {
    expect(
      parseGitSource('git@github.com:acme/flow.git@abc123', 'git@github.com:acme/flow.git@abc123'),
    ).toEqual({
      type: 'git',
      raw: 'git@github.com:acme/flow.git@abc123',
      cloneUrl: 'git@github.com:acme/flow.git',
      host: 'github.com',
      maintainer: 'acme',
      repo: 'flow',
      path: 'acme/flow',
      ref: 'abc123',
      pinned: true,
    });

    expect(parseGitSource('github.com/acme/flow@v1.0.0', 'github.com/acme/flow@v1.0.0')).toEqual({
      type: 'git',
      raw: 'github.com/acme/flow@v1.0.0',
      cloneUrl: 'https://github.com/acme/flow',
      host: 'github.com',
      maintainer: 'acme',
      repo: 'flow',
      path: 'acme/flow',
      ref: 'v1.0.0',
      pinned: true,
    });

    expect(isGitShorthand('github.com/acme/flow')).toBe(true);
    expect(isGitShorthand('localhost/team/flow')).toBe(true);
    expect(isGitShorthand('@acme/flow')).toBe(false);
    expect(isGitPackageInput('git@github.com:acme/flow')).toBe(true);
  });

  test('rejects unsafe traversal, leading slashes, empty refs, and invalid hosts', () => {
    const invalidInputs = [
      'github.com/../escape/repo',
      'https://github.com/acme/../secret',
      'https://github.com/acme/repo\\evil',
      'https://github.com/acme/repo\0',
      'https://github.com//acme/repo',
      '/github.com/acme/repo',
      'git@github.com:/acme/repo',
      'https://github.com/acme/repo@',
      'https://github.com/acme/repo@--upload-pack=evil',
      'https://github.com/single-segment',
      'notahost/acme/repo',
    ];
    for (const input of invalidInputs) {
      expect(() => parseGitSource(input, input)).toThrow();
    }
  });
});
