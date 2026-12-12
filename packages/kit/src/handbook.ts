import { join, posix, resolve } from 'node:path';
import type { Skill } from '@zf/tools';
import { readBounded } from './skills/files.ts';
import { loadSkills } from './skills/load-skills.ts';

// The source module and the packaged CLI entry both live at packages/<name>/<dir>/.
const installation = resolve(import.meta.dirname, '../../..');
export const getDocsPath = (): string => join(installation, 'docs');
export const getSkillsPath = (): string => join(installation, 'skills');
export const loadZedflowSkills = (): readonly Skill[] => loadSkills([getSkillsPath()]);

export const usesHandbook = (skills: readonly Skill[]): boolean =>
  skills.some((skill) => skill.filePath === join(getSkillsPath(), skill.name, 'SKILL.md'));

const checkPage = (page: string): string => {
  if (
    !/^(?:index|domains\/(?:[a-z][a-z0-9-]*\/)+(?:[a-z][a-z0-9-]*|DOMAIN|TERM|PROTOCOL))\.md$/.test(
      page,
    )
  ) {
    throw new Error('Expected index.md or a Markdown page under domains/');
  }
  return page;
};

const pageName = (link: string): string =>
  link.split('#', 1)[0]?.replace(/^(?:\.\.\/\.\.\/)?docs\//, '') ?? '';

/** Resolve a link within the installed handbook. No project directory participates. */
export const readDoc = (page = 'index.md', from?: string): string => {
  let path = pageName(page);
  if (from !== undefined) {
    const base = checkPage(pageName(from));
    if (posix.isAbsolute(path) || path.includes('\\')) {
      throw new Error('Expected a relative Markdown link');
    }
    path = path ? posix.join(posix.dirname(base), path) : base;
  }
  return readBounded(join(getDocsPath(), checkPage(path)));
};
