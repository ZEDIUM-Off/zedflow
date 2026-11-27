import { describe, expect, test } from 'vite-plus/test';
import {
  appendAssistantMessage,
  appendSteeringMessages,
  appendToolResultMessage,
  buildTurnModelCallInput,
  createInitialTurnContext,
  formatToolResultContent,
  selectNextTurnToolCall,
} from './agent-turn-helpers.ts';
import type { ModelCallResult, ToolCallResult } from './types.ts';

const baseUsage = {
  input: 10,
  output: 5,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 15,
  totalCost: 0,
};

describe('agent-turn-helpers', () => {
  test('creates initial context with defaults and builds assembled ModelCallInput', () => {
    const context = createInitialTurnContext({
      modelRef: { provider: 'fake', id: 'chat' },
      messages: [{ role: 'user', content: 'Hello', timestamp: 1 }],
      systemPrompt: 'Be concise.',
      tools: [{ name: 'lookup', description: 'Lookup key', parameters: {} }],
      thinkingLevel: 'medium',
      maxSteps: 4,
      temperature: 0.2,
      maxTokens: 256,
    });

    expect(context.maxSteps).toBe(4);
    expect(context.thinkingLevel).toBe('medium');
    expect(context.temperature).toBe(0.2);
    expect(context.maxTokens).toBe(256);

    const modelInput = buildTurnModelCallInput(context);
    expect(modelInput.modelRef).toEqual({ provider: 'fake', id: 'chat' });
    expect(modelInput.thinkingLevel).toBe('medium');
    expect(modelInput.temperature).toBe(0.2);
    expect(modelInput.maxTokens).toBe(256);
    expect(modelInput.request.systemPrompt).toBe('Be concise.');
    expect(modelInput.request.tools.map((t) => t.name)).toEqual(['lookup']);
    expect(modelInput.request.messages).toHaveLength(1);
  });

  test('selects next tool call and appends assistant and steering messages', () => {
    const base = createInitialTurnContext({
      modelRef: 'fake/chat',
      messages: [{ role: 'user', content: 'Hi', timestamp: 1 }],
    });
    expect(selectNextTurnToolCall(base)).toEqual({
      toolCallId: 'unknown',
      name: 'unknown',
      arguments: {},
    });
    expect(
      selectNextTurnToolCall({
        ...base,
        pendingToolCalls: [{ id: 'tc-1', name: 'read', arguments: { path: 'a.ts' } }],
      }),
    ).toEqual({ toolCallId: 'tc-1', name: 'read', arguments: { path: 'a.ts' } });

    const modelResult: ModelCallResult = {
      text: 'Checking...',
      thinking: 'Need to read file',
      toolCalls: [{ id: 'tc-1', name: 'read', arguments: { path: 'a.ts' } }],
      usage: baseUsage,
      stopReason: 'toolUse',
      modelRef: 'fake/chat',
    };
    const withAssistant = appendAssistantMessage(base.messages, modelResult);
    expect(withAssistant[1]).toMatchObject({
      role: 'assistant',
      content: 'Checking...',
      thinking: 'Need to read file',
      toolCalls: [{ id: 'tc-1', name: 'read', arguments: { path: 'a.ts' } }],
    });

    expect(appendSteeringMessages(withAssistant, [])).toBe(withAssistant);
    const steered = appendSteeringMessages(withAssistant, ['Focus on errors']);
    expect(steered).toHaveLength(3);
    expect(steered[2]).toMatchObject({ role: 'user', content: 'Focus on errors' });
  });

  test('formats completed, failed, interrupted, and restart_limit tool results preserving partial output', () => {
    const completed: ToolCallResult = {
      toolCallId: 'tc-1',
      name: 'read',
      ok: true,
      outcome: 'completed',
      text: 'file contents',
      durationMs: 2,
    };
    const interruptedWithPartial: ToolCallResult = {
      toolCallId: 'tc-2',
      name: 'deploy',
      ok: false,
      outcome: 'interrupted',
      text: 'uploaded 2/3 artifacts',
      error: 'Tool "deploy" was interrupted by a restart and may have partially run.',
      durationMs: 0,
    };
    const restartLimitNoError: ToolCallResult = {
      toolCallId: 'tc-3',
      name: 'bash',
      ok: false,
      outcome: 'restart_limit',
      text: '',
      durationMs: 0,
    };

    expect(formatToolResultContent(completed)).toBe('file contents');
    expect(formatToolResultContent(interruptedWithPartial)).toContain('interrupted by a restart');
    expect(formatToolResultContent(interruptedWithPartial)).toContain('uploaded 2/3 artifacts');
    expect(formatToolResultContent(restartLimitNoError)).toBe('Tool "bash" restart_limit');

    const messages = appendToolResultMessage([], interruptedWithPartial);
    expect(messages[0]).toMatchObject({
      role: 'toolResult',
      toolCallId: 'tc-2',
      toolName: 'deploy',
      isError: true,
    });
  });
});
