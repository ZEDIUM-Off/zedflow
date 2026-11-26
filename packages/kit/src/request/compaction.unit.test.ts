import { describe, expect, test } from 'vite-plus/test';
import { compactMessages, estimateMessageChars } from './compaction.ts';
import type { RequestMessage } from './pi-primitives.ts';

describe('compactMessages', () => {
  test('trims oldest non-pinned turns while keeping pinned messages and tool-call/result pairs atomic', () => {
    const messages: RequestMessage[] = [
      { role: 'user', content: 'Pinned goal', timestamp: 1, pinned: true },
      { role: 'user', content: 'Old turn 1 '.repeat(10), timestamp: 2 },
      {
        role: 'assistant',
        content: 'Calling lookup',
        toolCalls: [{ id: 'tc-1', name: 'lookup', arguments: { key: 'a'.repeat(40) } }],
        timestamp: 3,
      },
      {
        role: 'toolResult',
        toolCallId: 'tc-1',
        toolName: 'lookup',
        content: 'Result body '.repeat(10),
        isError: false,
        timestamp: 4,
      },
      { role: 'user', content: 'Latest question', timestamp: 5 },
    ];

    const compacted = compactMessages(messages, { maxChars: 60, preserveRecent: 1 });
    expect(compacted.truncated).toBe(true);
    expect(compacted.messages.map((m) => m.role)).toEqual(['user', 'user']);
    expect(compacted.messages[0]?.content).toBe('Pinned goal');
    expect(compacted.messages[1]?.content).toBe('Latest question');
    expect(compacted.droppedCount).toBe(3);
  });

  test('never leaves orphaned toolResult messages and estimates tokens accurately', () => {
    const messages: RequestMessage[] = [
      {
        role: 'toolResult',
        toolCallId: 'orphan',
        toolName: 'read',
        content: 'stale output',
        isError: false,
        timestamp: 1,
      },
      { role: 'user', content: '12345678', timestamp: 2 },
    ];
    const compacted = compactMessages(messages, { maxTokens: 10, charsPerToken: 4 });
    expect(compacted.messages).toHaveLength(1);
    expect(compacted.estimatedChars).toBe(
      estimateMessageChars({ role: 'user', content: '12345678', timestamp: 2 }),
    );
    expect(compacted.estimatedTokens).toBe(2);
  });
});
