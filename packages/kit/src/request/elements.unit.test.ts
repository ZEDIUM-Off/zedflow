import { defineTool } from '@zf/tools';
import { z } from 'zod';
import { describe, expect, test } from 'vite-plus/test';
import {
  createEmptyRequestDraft,
  CustomSectionElement,
  HistoryElement,
  SystemPromptElement,
  ToolListElement,
} from './elements.ts';

describe('request elements composition', () => {
  test('composes system, custom, history, and tools onto one RequestDraft', () => {
    const pipeline = [
      new SystemPromptElement('Core prompt'),
      new CustomSectionElement('Constraints', 'Keep output JSON.'),
      new HistoryElement([{ role: 'user', content: 'Hello', timestamp: 1 }]),
      new ToolListElement([
        defineTool({
          name: 'ping',
          description: 'Ping',
          replay: 'safe',
          __compiledInputSchema: {},
          output: z.string(),
          run: () => 'ok',
        }),
      ]),
    ];
    const draft = pipeline.reduce((acc, el) => el.render(acc), createEmptyRequestDraft());

    expect(draft.systemSections).toEqual(['Core prompt', '## Constraints\nKeep output JSON.']);
    expect(draft.messages).toHaveLength(1);
    expect(draft.tools.map((tool) => tool.name)).toEqual(['ping']);
  });
});
