import type { ModelCallResult, ToolCallResult } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import { createInitialAgentContext } from './helpers.ts';
import {
  appendAssistantMessage,
  appendToolResultMessage,
  buildAgentModelCallInput,
  formatToolResultContent,
  resolveToolNames,
  selectNextAgentToolCall,
} from './turn-helpers.ts';

const BASE_MODEL = { provider: 'fake', id: 'chat' };

const EMPTY_USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  totalCost: 0,
};

describe('agent tool resolution and input builders', () => {
  test('resolveToolNames expands builtin presets and deduplicates entries', () => {
    expect(resolveToolNames(['readonly', 'read', 'custom_tool'])).toEqual([
      'read',
      'grep',
      'find',
      'ls',
      'custom_tool',
    ]);
    expect(resolveToolNames(['coding'])).toEqual(['read', 'bash', 'edit', 'write']);
  });

  test('buildAgentModelCallInput assembles system prompt, tool specs, and history', () => {
    const ctx = createInitialAgentContext({
      model: BASE_MODEL,
      thinking: 'medium',
      systemPrompt: 'Help carefully',
      tools: ['readonly'],
      messages: [{ role: 'user', content: 'Hello', timestamp: 1 }],
    });
    const input = buildAgentModelCallInput(ctx);
    expect(input.modelRef).toEqual(BASE_MODEL);
    expect(input.thinkingLevel).toBe('medium');
    expect(input.request.systemPrompt).toContain('Help carefully');
    expect(input.request.tools.map((tool) => tool.name)).toEqual(['read', 'grep', 'find', 'ls']);
    expect(input.request.messages).toHaveLength(1);
  });

  test('selectNextAgentToolCall returns first pending call with allowlist', () => {
    const ctx = {
      ...createInitialAgentContext({ model: BASE_MODEL, tools: ['readonly'] }),
      pendingToolCalls: [
        { id: 'tc-1', name: 'read', arguments: { path: 'a.ts' } },
        { id: 'tc-2', name: 'grep', arguments: { pattern: 'foo' } },
      ],
    };
    expect(selectNextAgentToolCall(ctx)).toEqual({
      toolCallId: 'tc-1',
      name: 'read',
      arguments: { path: 'a.ts' },
      allowlist: ['read', 'grep', 'find', 'ls'],
    });
  });
});

describe('agent message and tool result formatting', () => {
  test('appendAssistantMessage includes optional thinking and toolCalls', () => {
    const result: ModelCallResult = {
      text: 'Calling read',
      thinking: 'Need file contents',
      toolCalls: [{ id: 'tc-1', name: 'read', arguments: { path: 'a.ts' } }],
      usage: EMPTY_USAGE,
      stopReason: 'toolUse',
      modelRef: 'fake/chat',
    };
    const next = appendAssistantMessage([], result);
    expect(next[0]).toMatchObject({
      role: 'assistant',
      content: 'Calling read',
      thinking: 'Need file contents',
      toolCalls: result.toolCalls,
    });
  });

  test('formatToolResultContent preserves interrupted and restart_limit info with partial output', () => {
    const interrupted: ToolCallResult = {
      toolCallId: 'tc-1',
      name: 'bash',
      ok: false,
      outcome: 'interrupted',
      text: 'step 1 ok\nstep 2 partial',
      error: 'Process killed during crash',
      durationMs: 50,
    };
    const restartLimit: ToolCallResult = {
      toolCallId: 'tc-2',
      name: 'bash',
      ok: false,
      outcome: 'restart_limit',
      text: 'partial log',
      durationMs: 10,
    };
    expect(formatToolResultContent(interrupted)).toContain('[interrupted]');
    expect(formatToolResultContent(interrupted)).toContain('Partial output:\nstep 1 ok');
    expect(formatToolResultContent(restartLimit)).toContain('restart_limit');
    expect(formatToolResultContent(restartLimit)).toContain('partial log');
  });

  test('appendToolResultMessage records tool result role, error flag, and formatted text', () => {
    const failed: ToolCallResult = {
      toolCallId: 'tc-9',
      name: 'read',
      ok: false,
      outcome: 'failed',
      text: '',
      error: 'ENOENT',
      durationMs: 2,
    };
    const messages = appendToolResultMessage([], failed);
    expect(messages[0]).toMatchObject({
      role: 'toolResult',
      toolCallId: 'tc-9',
      toolName: 'read',
      content: 'ENOENT',
      isError: true,
    });
  });
});
