import { defineTool } from '@zf/tools';
import { z } from 'zod';
import { describe, expect, test } from 'vite-plus/test';
import { RequestAssembler } from './assemble.ts';
import {
  CustomSectionElement,
  HistoryElement,
  SystemPromptElement,
  ToolListElement,
} from './elements.ts';

describe('RequestAssembler', () => {
  test('runs ordered element pipeline and records exact RequestProvenance per element', () => {
    const assembler = new RequestAssembler([new SystemPromptElement('Base prompt', 'sys-base')])
      .use(new CustomSectionElement('Policy', 'No secrets.', 'policy-sec'))
      .use(
        new ToolListElement(
          [
            defineTool({
              name: 'read',
              description: 'Read file',
              replay: 'safe',
              __compiledInputSchema: {},
              output: z.string(),
              run: () => 'ok',
            }),
          ],
          'tools',
        ),
      );

    const result = assembler.assemble([
      new HistoryElement([{ role: 'user', content: 'Check repo', timestamp: 1 }], 'history-1'),
    ]);

    expect(assembler.elements).toHaveLength(3);
    expect(result.systemPrompt).toBe('Base prompt\n\n## Policy\nNo secrets.');
    expect(result.messages).toHaveLength(1);
    expect(result.tools).toHaveLength(1);
    expect(result.provenance).toEqual([
      { elementId: 'sys-base', section: 'system', chars: 11, itemCount: 1 },
      { elementId: 'policy-sec', section: 'custom', chars: 21, itemCount: 1 },
      { elementId: 'tools', section: 'tools', chars: 15, itemCount: 1 },
      { elementId: 'history-1', section: 'messages', chars: 10, itemCount: 1 },
    ]);
  });
});
