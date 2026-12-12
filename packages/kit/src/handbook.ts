import { join, resolve } from 'node:path';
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

/** Read only portable handbook pages. Never interpret a link as a project path. */
export const readDoc = (page = 'index.md'): string => {
  const path = page.split('#', 1)[0]?.replace(/^(?:\.\.\/\.\.\/)?docs\//, '') ?? '';
  if (
    !/^(?:index|domains\/(?:[a-z][a-z0-9-]*\/)+(?:[a-z][a-z0-9-]*|DOMAIN|TERM|PROTOCOL|COLLECTION))\.md$/.test(
      path,
    )
  ) {
    throw new Error('Expected index.md or a Markdown page under domains/');
  }
  return readBounded(join(getDocsPath(), path));
};
