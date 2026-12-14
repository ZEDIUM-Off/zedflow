import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vite-plus/test';
import {
  getDocsPath,
  getSkillsPath,
  loadZedflowSkills,
  parseDocLink,
  readDoc,
  usesHandbook,
} from './handbook.ts';

test('resolves installed skills and their document links from the package, not the project', () => {
  const skills = loadZedflowSkills();
  expect(usesHandbook(skills)).toBe(true);
  expect(usesHandbook([])).toBe(false);
  expect(getSkillsPath()).toEqual(resolve('skills'));
  expect(getDocsPath()).toEqual(resolve('docs'));
  expect(parseDocLink('../../docs/domains/development/handbook.md#use')).toEqual({
    page: 'domains/development/handbook.md',
    fragment: 'use',
  });
  expect(readDoc()).toEqual(readFileSync(join(getDocsPath(), 'index.md'), 'utf8'));
  for (const skill of skills) {
    const body = readFileSync(skill.filePath, 'utf8');
    const links = [...body.matchAll(/\]\((\.\.\/\.\.\/docs\/[^)]+)\)/g)];
    expect(links.length, skill.name).toBeGreaterThan(0);
    for (const [, target] of links) {
      expect(readDoc(target)).toContain('# ');
    }
  }
});

test.each([
  '../README.md',
  'domains/../package.json',
  '/etc/passwd',
  'domains/a\\b.md',
  'docs/.vitepress/config.mts',
  'file:///index.md',
  'notes.md',
  'domains/a/%2e%2e/x.md',
])('refuses non-handbook path %s', (path) => {
  expect(() => readDoc(path)).toThrow('Expected index.md');
});

test('resolves cross-domain links within the installation and rejects escapes', () => {
  const from = '../../docs/domains/development/handbook.md';
  expect(readDoc('../product/terms/machine/TERM.md#use', from)).toEqual(
    readDoc('domains/product/terms/machine/TERM.md'),
  );
  expect(readDoc('#contributors', from)).toEqual(readDoc(from));
  expect(() => readDoc('../../../README.md', from)).toThrow('Expected');
  expect(() => readDoc('/index.md', from)).toThrow('relative');
  expect(() => readDoc('index.md', '../outside.md')).toThrow('Expected');
});
