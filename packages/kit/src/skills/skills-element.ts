import { formatSkillsForPrompt, type Skill } from '@zf/tools';
import { usesHandbook } from '../handbook.ts';
import type { RequestDraft, RequestElement } from '../request/request-element.ts';
import { MAX_SKILL_BYTES } from './files.ts';

export class SkillsElement implements RequestElement {
  public readonly id = 'skills';
  public readonly section = 'system' as const;
  readonly #prompt: string;

  public constructor(skills: readonly Skill[]) {
    const metadata = formatSkillsForPrompt([...skills], 'indirect').replace(
      "Resolve relative paths against the skill's directory (parent of SKILL.md). Use absolute paths in tool calls.",
      'Resolve resources relative to the configured skill directory.',
    );
    const handbook = usesHandbook(skills)
      ? '\nFor Zedflow tasks only, start at await docs.read("index.md"). Pass skill links starting with ../../docs/ to docs.read(link). Follow a relative page link with await docs.read(link, sourcePage).'
      : '';
    this.#prompt =
      metadata.length === 0
        ? ''
        : `${metadata}\n\nRead configured skills through await skills.read(name). Read relative resources through await skills.read(name, path). List resources through await skills.list(name). These helpers are available inside codeCall; do not pass absolute paths.${handbook}`;
    if (Buffer.byteLength(this.#prompt) > MAX_SKILL_BYTES) {
      throw new Error('Skills prompt exceeds output limit');
    }
  }

  public readonly render = (draft: RequestDraft): RequestDraft => {
    if (this.#prompt.length === 0) {
      return draft;
    }
    return { ...draft, systemSections: [...draft.systemSections, this.#prompt] };
  };
}
