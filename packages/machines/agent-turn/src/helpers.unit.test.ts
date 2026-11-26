import { assertJsonSerializable, type ModelCallResult, type ToolCallResult } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import {
  appendAssistantMessage,
  appendToolResultMessage,
  buildModelCallInput,
  buildTurnRequest,
  createInitialTurnContext,
  resolveToolNames,
  selectNextToolCall,
} from './helpers.ts';

const SAMPLE_USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  totalCost: 0,
};

describe('agent-turn request helpers', () => {
  test('createInitialTurnContext produces strictly JSON-serializable state', () => {
    const ctx = createInitialTurnContext({
      model: { provider: 'fake', id: 'chat' },
      prompt: 'Hello world',
      tools: ['coding'],
    });
    assertJsonSerializable(ctx, 'turnContext');
    expect(ctx.messages).toHaveLength(1);
    expect(ctx.messages[0]?.content).toBe('Hello world');
    expect(ctx.maxSteps).toBe(8);
  });

  test('resolveToolNames expands builtin presets and deduplicates', () => {
    const resolved = resolveToolNames(['coding', 'read', 'custom_tool']);
    expect(resolved).toEqual(['read', 'bash', 'edit', 'write', 'custom_tool']);
  });

  test('buildTurnRequest assembles system, tools, and compacted history', () => {
    const ctx = createInitialTurnContext({
      model: { provider: 'fake', id: 'chat' },
      systemPrompt: 'System guide',
      tools: ['lookup'],
      maxChars: 40,
      messages: [
        { role: 'user', content: 'A very long earlier message that exceeds limit', timestamp: 1 },
        { role: 'assistant', content: 'Old reply', timestamp: 2 },
        { role: 'user', content: 'Recent', timestamp: 3 },
      ],
    });
    const req = buildTurnRequest(ctx);
    expect(req.systemPrompt).toBe('System guide');
    expect(req.tools.map((t) => t.name)).toEqual(['lookup']);
    expect(req.messages.some((m) => m.content === 'Recent')).toBe(true);
  });
});

describe('agent-turn message and tool helpers', () => {
  test('buildModelCallInput forwards model ref and thinking level', () => {
    const ctx = createInitialTurnContext({
      model: { provider: 'fake', id: 'm1' },
      thinking: 'medium',
      prompt: 'Plan',
    });
    const input = buildModelCallInput(ctx);
    expect(input.modelRef).toEqual({ provider: 'fake', id: 'm1' });
    expect(input.thinkingLevel).toBe('medium');
  });

  test('appendAssistantMessage and appendToolResultMessage preserve sequence', () => {
    const modelResult: ModelCallResult = {
      text: 'Calling tool',
      thinking: 'step 1',
      toolCalls: [{ id: 'tc-1', name: 'read', arguments: { path: 'a.ts' } }],
      usage: SAMPLE_USAGE,
      stopReason: 'toolUse',
      modelRef: 'fake/m1',
    };
    const toolResult: ToolCallResult = {
      toolCallId: 'tc-1',
      name: 'read',
      ok: false,
      text: '',
      error: 'ENOENT',
      durationMs: 2,
    };
    const withAssistant = appendAssistantMessage([], modelResult);
    const withTool = appendToolResultMessage(withAssistant, toolResult);
    expect(withTool).toHaveLength(2);
    expect(withTool[1]).toMatchObject({ role: 'toolResult', content: 'ENOENT', isError: true });
  });

  test('selectNextToolCall returns first pending call with expanded allowlist', () => {
    const base = createInitialTurnContext({
      model: { provider: 'fake', id: 'm1' },
      tools: ['readonly'],
    });
    const ctx = {
      ...base,
      pendingToolCalls: [{ id: 'tc-2', name: 'grep', arguments: { pattern: 'foo' } }],
    };
    const call = selectNextToolCall(ctx);
    expect(call).toEqual({
      toolCallId: 'tc-2',
      name: 'grep',
      arguments: { pattern: 'foo' },
      allowlist: ['read', 'grep', 'find', 'ls'],
    });
  });
});
