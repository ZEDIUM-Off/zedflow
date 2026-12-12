import { statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { loadSkillsFromDir, type Skill } from '@zf/tools';
import { assertWithin, readBounded, scanFiles, MAX_SKILL_BYTES } from './files.ts';

const loadPath = (path: string): readonly Skill[] => {
  const absolute = resolve(path);
  const isFile = statSync(absolute).isFile();
  const root = isFile ? dirname(absolute) : absolute;
  // Preflight before Pi discovery: Pi follows directory links and reads files eagerly.
  const files = scanFiles(root);
  for (const file of files.filter(
    (file) =>
      file.endsWith('.md') || ['.gitignore', '.ignore', '.fdignore'].includes(basename(file)),
  )) {
    readBounded(file);
  }
  const result = loadSkillsFromDir({ dir: root, source: 'path' });
  return result.skills.filter((skill) => !isFile || resolve(skill.filePath) === absolute);
};

const normalizeSkill = (skill: Skill): Skill => {
  const baseDir = resolve(skill.baseDir);
  const filePath = resolve(skill.filePath);
  assertWithin(baseDir, filePath);
  readBounded(filePath);
  return Object.freeze({ ...skill, baseDir, filePath });
};

/** Discover only explicitly configured paths. Duplicate names are rejected, identical files deduplicated. */
export const loadSkills = (paths: readonly string[]): readonly Skill[] => {
  const skills = new Map<string, Skill>();
  const files = new Set<string>();
  for (const path of paths) {
    for (const skill of loadPath(path)) {
      addSkill(skills, files, normalizeSkill(skill));
    }
  }
  return Object.freeze([...skills.values()]);
};

const addSkill = (skills: Map<string, Skill>, files: Set<string>, skill: Skill): void => {
  if (files.has(skill.filePath)) {
    return;
  }
  if (skills.has(skill.name)) {
    throw new Error(`Duplicate skill name: ${skill.name}`);
  }
  skills.set(skill.name, skill);
  files.add(skill.filePath);
  if (
    skills.size > 128 ||
    Buffer.byteLength(JSON.stringify([...skills.values()])) > MAX_SKILL_BYTES
  ) {
    throw new Error('Configured skills exceed metadata limit');
  }
};
