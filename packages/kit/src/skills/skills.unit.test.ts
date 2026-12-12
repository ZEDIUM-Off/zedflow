import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createEmptyRequestDraft } from '../request/request-element.ts';
import { loadSkills, readSkill, listSkillFiles, SkillsElement } from './index.ts';

const roots: string[] = [];
const fixture = () => {
  mkdirSync('.artifacts/tmp', { recursive: true });
  const root = mkdtempSync(resolve('.artifacts/tmp/skills-'));
  roots.push(root);
  mkdirSync(join(root, 'zf-test/resources'), { recursive: true });
  writeFileSync(
    join(root, 'zf-test/SKILL.md'),
    '---\nname: zf-test\ndescription: Test metadata\n---\nSECRET BODY',
  );
  writeFileSync(join(root, 'zf-test/resources/example.ts'), 'export const value = 42;');
  return root;
};

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('configured progressive skills', () => {
  test('loads only explicit paths, deduplicates files, and renders metadata without body', () => {
    const root = fixture();
    const skills = loadSkills([root, join(root, 'zf-test/SKILL.md')]);
    expect(loadSkills([])).toEqual([]);
    expect(skills).toHaveLength(1);
    const draft = createEmptyRequestDraft();
    const rendered = new SkillsElement(skills).render(draft);
    expect(rendered.systemSections.join('')).toContain('Test metadata');
    expect(rendered.systemSections.join('')).toContain('await skills.read(name)');
    expect(rendered.systemSections.join('')).not.toContain('SECRET BODY');
    expect(new SkillsElement([]).render(draft)).toBe(draft);
    expect(readSkill(skills, 'zf-test')).toContain('SECRET BODY');
    expect(readSkill(skills, 'zf-test', 'resources/example.ts')).toContain('42');
    expect(listSkillFiles(skills, 'zf-test')).toEqual(['SKILL.md', 'resources/example.ts']);
  });

  test('rejects unknown skills, traversal, absolute paths and duplicate names', () => {
    const root = fixture();
    const skills = loadSkills([root]);
    expect(() => readSkill(skills, 'ambient')).toThrow('configured');
    expect(() => listSkillFiles(skills, 'ambient')).toThrow('configured');
    for (const path of ['../other', '/etc/passwd', '', 'resources\\example.ts']) {
      expect(() => readSkill(skills, 'zf-test', path)).toThrow();
    }
    expect(() => loadSkills([root, fixture()])).toThrow('Duplicate skill name');
  });

  test('rejects discovery and resource symlinks, including links added after loading', () => {
    const root = fixture();
    const skills = loadSkills([root]);
    symlinkSync('/etc/passwd', join(root, 'zf-test/resources/link'));
    expect(() => readSkill(skills, 'zf-test', 'resources/link')).toThrow('symlink');
    expect(() => listSkillFiles(skills, 'zf-test')).toThrow('symlink');
    expect(() => loadSkills([root])).toThrow('symlink');
    rmSync(join(root, 'zf-test/resources/link'));
    symlinkSync(root, join(root, 'loop'));
    expect(() => loadSkills([root])).toThrow('symlink');
  });

  test('bounds file bytes, metadata output, directory entries and rejects special files', () => {
    const root = fixture();
    const skills = loadSkills([root]);
    writeFileSync(join(root, 'zf-test/resources/large'), 'x'.repeat(65537));
    expect(() => readSkill(skills, 'zf-test', 'resources/large')).toThrow('at most');
    expect(() => readSkill(skills, 'zf-test', 'resources')).toThrow('regular');
    expect(
      () =>
        new SkillsElement(skills.map((skill) => ({ ...skill, description: 'x'.repeat(65536) }))),
    ).toThrow('limit');
    for (let index = 0; index < 1025; index++) {
      writeFileSync(join(root, `zf-test/resources/${index}`), '');
    }
    expect(() => listSkillFiles(skills, 'zf-test')).toThrow('entry limit');
  });

  test('hides explicit-only skills from the prompt while allowing configured reads', () => {
    const root = fixture();
    const skills = loadSkills([root]).map((skill) => ({ ...skill, disableModelInvocation: true }));
    const draft = createEmptyRequestDraft();
    expect(new SkillsElement(skills).render(draft)).toBe(draft);
    expect(readSkill(skills, 'zf-test')).toContain('SECRET BODY');
  });

  test('loads the shipped library and keeps capitalization and recipes on demand', () => {
    const skills = loadSkills(['skills']);
    expect(skills.map((skill) => skill.name).sort()).toEqual([
      'zf',
      'zf-agent',
      'zf-client',
      'zf-codecall',
      'zf-graph-of-thoughts',
      'zf-machine',
      'zf-xstate',
    ]);
    const prompt = new SkillsElement(skills)
      .render(createEmptyRequestDraft())
      .systemSections.join('');
    expect(prompt).not.toContain('Capitalization');
    expect(prompt).not.toContain('runGraph');
    expect(readSkill(skills, 'zf-agent')).toContain('../../docs/domains/agents/capitalization.md');
    expect(prompt).toContain('docs.read');
    expect(prompt).not.toContain('Extract an approved revision');
    expect(listSkillFiles(skills, 'zf-graph-of-thoughts')).toContain('recipes/sort-graph.ts');
  });
});
