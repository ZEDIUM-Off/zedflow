import { defineTool } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { createEmptyRequestDraft } from './request-element.ts';
import { ToolListElement } from './tool-list-element.ts';

describe('ToolListElement', () => {
  test('normalizes ZedflowTool and RequestToolSpec entries and deduplicates by name', () => {
    const customTool = defineTool({
      name: 'lookup',
      description: 'Lookup key',
      schema: z.object({ key: z.string() }),
      run: ({ key }) => key,
    });
    const first = new ToolListElement([customTool], 'tools-a');
    const second = new ToolListElement(
      [
        { name: 'lookup', description: 'Duplicate', parameters: {} },
        { name: 'write_note', description: 'Write note', parameters: { type: 'object' } },
      ],
      'tools-b',
    );
    const afterFirst = first.render(createEmptyRequestDraft());
    const afterSecond = second.render(afterFirst);

    expect(afterSecond.tools.map((tool) => tool.name)).toEqual(['lookup', 'write_note']);
    expect(afterSecond.tools[0]?.description).toBe('Lookup key');
  });
});
