import { isAbsolute, relative, resolve } from 'node:path';
import type { Skill } from '@zf/tools';
import { assertNoSymlink, assertWithin, readBounded, scanFiles } from './files.ts';

const findSkill = (skills: readonly Skill[], name: string): Skill => {
  const matches = skills.filter((skill) => skill.name === name);
  if (matches.length !== 1 || !matches[0]) {
    throw new Error(`Expected one configured skill named: ${name}`);
  }
  return matches[0];
};

export const readSkill = (skills: readonly Skill[], name: string, path?: string): string => {
  const skill = findSkill(skills, name);
  if (path !== undefined && (path.length === 0 || isAbsolute(path) || path.includes('\\'))) {
    throw new Error('Skill resource path must be relative and nonempty');
  }
  const file = path === undefined ? resolve(skill.filePath) : resolve(skill.baseDir, path);
  assertNoSymlink(skill.baseDir);
  assertWithin(resolve(skill.baseDir), file);
  return readBounded(file);
};

export const listSkillFiles = (skills: readonly Skill[], name: string): readonly string[] => {
  const skill = findSkill(skills, name);
  return Object.freeze(
    scanFiles(resolve(skill.baseDir)).map((file) => relative(skill.baseDir, file)),
  );
};
