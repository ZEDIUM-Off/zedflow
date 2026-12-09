import { defineTool } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { createEmptyRequestDraft } from './request-element.ts';
import { ToolListElement } from './tool-list-element.ts';

describe('ToolListElement', () => {
  test('normalizes ZedflowTool schemas and deduplicates by name', () => {
    const customTool = defineTool({
      name: 'lookup',
      description: 'Lookup key',
      input: z.object({ key: z.string() }),
      output: z.string(),
      replay: 'safe',
      run: ({ key }) => key,
    });
    const first = new ToolListElement([customTool], 'tools-a');
    const second = new ToolListElement(
      [
        customTool,
        defineTool({
          name: 'write_note',
          description: 'Write note',
          replay: 'safe',
          input: z.object({}),
          output: z.string(),
          run: () => 'ok',
        }),
      ],
      'tools-b',
    );
    const afterFirst = first.render(createEmptyRequestDraft());
    const afterSecond = second.render(afterFirst);

    expect(afterSecond.tools.map((tool) => tool.name)).toEqual(['lookup', 'write_note']);
    expect(afterSecond.tools[0]?.description).toBe('Lookup key');
    expect(afterSecond.tools[0]?.parameters).toEqual(customTool.inputSchema);
  });
});
