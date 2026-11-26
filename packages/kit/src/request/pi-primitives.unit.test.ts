import { describe, expect, test } from 'vite-plus/test';
import { fromPiAgentMessages, toPiContext, toPiMessage } from './pi-primitives.ts';

describe('pi-primitives', () => {
  test('converts AssembledRequest into Pi AI Context preserving messages, images, and tools', () => {
    const context = toPiContext({
      systemPrompt: 'System rules',
      messages: [
        {
          role: 'user',
          content: 'Inspect this',
          images: [{ mimeType: 'image/png', data: 'AAAA' }],
          timestamp: 1,
        },
        {
          role: 'assistant',
          content: 'Calling tool',
          thinking: 'plan',
          toolCalls: [{ id: 'tc-1', name: 'read', arguments: { path: 'a.ts' } }],
          timestamp: 2,
        },
        {
          role: 'toolResult',
          toolCallId: 'tc-1',
          toolName: 'read',
          content: 'file contents',
          isError: false,
          timestamp: 3,
        },
      ],
      tools: [{ name: 'read', description: 'Read file', parameters: { type: 'object' } }],
      provenance: [],
    });

    expect(context.systemPrompt).toBe('System rules');
    expect(context.messages).toHaveLength(3);
    expect(context.tools).toHaveLength(1);

    const roundTrip = fromPiAgentMessages(context.messages);
    expect(roundTrip).toHaveLength(3);
    expect(roundTrip[0]?.role).toBe('user');
    expect(roundTrip[1]?.role).toBe('assistant');
    expect(roundTrip[2]?.role).toBe('toolResult');
  });

  test('converts simple user text messages cleanly', () => {
    const msg = toPiMessage({ role: 'user', content: 'hello', timestamp: 10 });
    expect(msg).toEqual({ role: 'user', content: 'hello', timestamp: 10 });
  });
});
