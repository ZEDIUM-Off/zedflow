import { assertJsonSerializable } from '@zf/kit';
import { createReadOnlyTools } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import {
  appendUserPrompt,
  compactAgentHistory,
  consumeQueuedSteering,
  createInitialAgentContext,
  estimateContextChars,
  normalizeAgentTools,
  queueSteeringPrompt,
  resetAgentHistory,
} from './helpers.ts';

describe('agent context helpers', () => {
  test('keeps real tools out of serializable context and consumes a nonempty initial prompt', () => {
    const tools = createReadOnlyTools('.');
    const ctx = createInitialAgentContext({ tools, prompt: 'Inspect' });
    assertJsonSerializable(ctx);
    expect(ctx.toolSpecs).toEqual(normalizeAgentTools(tools));
    expect(ctx.toolSpecs[0]?.parameters).toEqual(tools[0]?.inputSchema);
    expect(ctx.messages).toMatchObject([{ role: 'user', content: 'Inspect' }]);
    expect(ctx.initialPrompt).toBe('Inspect');
    expect(createInitialAgentContext({ prompt: '  ' }).initialPrompt).toBeNull();
    expect(createInitialAgentContext().maxTokens).toBeNull();
  });
  test('appends prompts, queues steering and resets all conversation counters', () => {
    const ctx = createInitialAgentContext();
    expect(appendUserPrompt(ctx, 'Hello').messages).toMatchObject([{ content: 'Hello' }]);
    const patch = queueSteeringPrompt(ctx, 'Refine');
    expect(consumeQueuedSteering([], patch.queuedSteering ?? [])).toMatchObject([
      { content: 'Refine' },
    ]);
    expect(resetAgentHistory()).toMatchObject({
      messages: [],
      pendingToolCalls: [],
      queuedSteering: [],
      modelCalls: 0,
      turnCount: 0,
      toolCallsExecuted: 0,
      lastReply: '',
      lastError: null,
      usage: { totalTokens: 0, costUsd: 0 },
    });
  });
  test('compacts older history while preserving recent messages', () => {
    const ctx = createInitialAgentContext({
      compactionThresholdChars: 50,
      messages: [
        { role: 'user', content: 'Older message with plenty of characters', timestamp: 1 },
        { role: 'assistant', content: 'Older reply with plenty of characters', timestamp: 2 },
        { role: 'user', content: 'Latest', timestamp: 3 },
        { role: 'assistant', content: 'Done', timestamp: 4 },
      ],
    });
    expect(estimateContextChars(ctx.messages)).toBeGreaterThan(50);
    expect(compactAgentHistory(ctx).messages?.length).toBeLessThan(4);
    expect(compactAgentHistory(ctx).messages?.slice(-2)).toEqual(ctx.messages.slice(-2));
  });
});
