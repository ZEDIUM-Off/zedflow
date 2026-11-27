import { assertJsonSerializable } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import {
  appendUserPrompt,
  compactAgentHistory,
  consumeQueuedSteering,
  createInitialAgentContext,
  estimateContextChars,
  queueSteeringPrompt,
  resetAgentHistory,
} from './helpers.ts';

const BASE_MODEL = { provider: 'fake', id: 'chat' };

describe('agent context initialization and prompt helpers', () => {
  test('createInitialAgentContext yields JSON-serializable state with defaults', () => {
    const ctx = createInitialAgentContext({ model: BASE_MODEL });
    assertJsonSerializable(ctx, 'agentContext');
    expect(ctx.thinking).toBe('off');
    expect(ctx.tools).toEqual(['coding']);
    expect(ctx.maxSteps).toBe(12);
    expect(ctx.turnStep).toBe(0);
    expect(ctx.toolCallsExecuted).toBe(0);
    expect(ctx.pendingToolCalls).toEqual([]);
  });

  test('createInitialAgentContext supports string model references', () => {
    const ctx = createInitialAgentContext({ model: 'fake/chat-str', maxSteps: 5 });
    expect(ctx.model).toBe('fake/chat-str');
    expect(ctx.maxSteps).toBe(5);
  });

  test('appendUserPrompt appends message and resets turn fields', () => {
    const ctx = {
      ...createInitialAgentContext({ model: BASE_MODEL }),
      turnStep: 3,
      pendingToolCalls: [{ id: 'tc-1', name: 'read', arguments: {} }],
      lastError: 'old error',
    };
    const patch = appendUserPrompt(ctx, 'Explain this file');
    expect(patch.lastError).toBeNull();
    expect(patch.turnStep).toBe(0);
    expect(patch.pendingToolCalls).toEqual([]);
    expect(patch.messages?.[0]).toMatchObject({ role: 'user', content: 'Explain this file' });
  });

  test('queueSteeringPrompt and consumeQueuedSteering preserve steering order', () => {
    const ctx = createInitialAgentContext({ model: BASE_MODEL });
    const patch = queueSteeringPrompt(ctx, 'Also check edge cases');
    expect(patch.queuedSteering).toEqual(['Also check edge cases']);
    const merged = consumeQueuedSteering(ctx.messages, patch.queuedSteering ?? []);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.content).toBe('Also check edge cases');
  });
});

describe('agent compaction and reset helpers', () => {
  test('estimateContextChars and compactAgentHistory trim older messages', () => {
    const ctx = createInitialAgentContext({
      model: BASE_MODEL,
      maxContextChars: 50,
      messages: [
        { role: 'user', content: 'Older message one with plenty of characters', timestamp: 1 },
        { role: 'assistant', content: 'Older reply one with plenty of characters', timestamp: 2 },
        { role: 'user', content: 'Latest', timestamp: 3 },
        { role: 'assistant', content: 'Done', timestamp: 4 },
      ],
    });
    expect(estimateContextChars(ctx.messages)).toBeGreaterThan(50);
    const patch = compactAgentHistory(ctx);
    expect(patch.messages?.length).toBeLessThan(ctx.messages.length);
    expect(patch.messages?.some((m) => m.content === 'Latest')).toBe(true);
  });

  test('resetAgentHistory clears messages, pending calls, counters, and errors', () => {
    expect(resetAgentHistory()).toEqual({
      messages: [],
      pendingToolCalls: [],
      queuedSteering: [],
      turnStep: 0,
      turnCount: 0,
      toolCallsExecuted: 0,
      lastReply: '',
      lastError: null,
    });
  });
});
