import type { ModelCallResult, ToolCallResult } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import { createInitialAgentContext } from './helpers.ts';
import {
  handleCancel,
  handleCompaction,
  handleModelDone,
  handlePrompt,
  handleToolDone,
  handleTurnError,
} from './transitions.ts';

const MODEL = { provider: 'fake', id: 'chat' };
const USAGE = {
  inputTokens: 1,
  outputTokens: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  costUsd: 0,
};

const modelResult = (overrides: Partial<ModelCallResult> = {}): ModelCallResult => ({
  text: 'ok',
  thinking: '',
  toolCalls: [],
  usage: USAGE,
  stopReason: 'stop',
  modelRef: 'fake/chat',
  ...overrides,
});

describe('prompt, cancel, error, and compaction transitions', () => {
  test('handlePrompt transitions to turn and handleCancel resets turn state to #agent.idle', () => {
    const ctx = createInitialAgentContext({ model: MODEL });
    expect(handlePrompt(ctx, 'Hello')).toMatchObject({
      target: 'turn',
      context: { pendingToolCalls: [], lastError: null },
    });
    expect(handleCancel()).toEqual({
      target: '#agent.idle',
      context: { pendingToolCalls: [], queuedSteering: [] },
    });
  });

  test('handleTurnError records error string and clears active turn fields', () => {
    expect(handleTurnError(createInitialAgentContext({}), new Error('boom'))).toEqual({
      target: '#agent.idle',
      context: { lastError: 'boom', pendingToolCalls: [], queuedSteering: [] },
    });
  });

  test('autoStop failures stop with the error even when the model-call limit is reached', () => {
    const context = createInitialAgentContext({ autoStop: true, maxTurns: 1 });
    expect(handleTurnError(context, new Error('boom'))).toMatchObject({
      target: '#agent.stopped',
      context: { stopReason: 'error', lastError: 'boom' },
    });
    expect(handleModelDone(context, modelResult({ stopReason: 'error' }))).toMatchObject({
      target: '#agent.stopped',
      context: { stopReason: 'error', lastError: 'Model call failed', modelCalls: 1 },
    });
  });

  test('handleCompaction transitions to turn when steering is queued, else idle', () => {
    const base = createInitialAgentContext({
      model: MODEL,
      compactionThresholdChars: 40,
      messages: [
        { role: 'user', content: 'Long older prompt exceeding budget', timestamp: 1 },
        { role: 'assistant', content: 'Long older reply exceeding budget', timestamp: 2 },
        { role: 'user', content: 'Recent', timestamp: 3 },
        { role: 'assistant', content: 'Done', timestamp: 4 },
      ],
    });
    expect(handleCompaction(base).target).toBe('idle');
    const steered = handleCompaction({ ...base, queuedSteering: ['Continue'] });
    expect(steered.target).toBe('turn');
    expect(steered.context.queuedSteering).toEqual([]);
  });
});

describe('model and tool completion transitions', () => {
  test('handleModelDone routes error, toolCalls, steering, compacting, and idle', () => {
    const ctx = createInitialAgentContext({
      model: MODEL,
      maxTurns: 4,
      compactionThresholdChars: 20,
    });
    expect(
      handleModelDone(ctx, modelResult({ stopReason: 'error', errorMessage: 'bad' })).target,
    ).toBe('#agent.idle');
    expect(
      handleModelDone(
        ctx,
        modelResult({ toolCalls: [{ id: 'tc-1', name: 'read', arguments: {} }] }),
      ).target,
    ).toBe('executingTools');
    expect(handleModelDone({ ...ctx, queuedSteering: ['Pivot'] }, modelResult())).toMatchObject({
      target: 'checkingModel',
      reenter: true,
    });
    expect(
      handleModelDone(ctx, modelResult({ text: 'A long reply exceeding twenty chars' })).target,
    ).toBe('#agent.compacting');
  });

  test('handleToolDone handles Pi-style steering, remaining tools, and return to callingModel', () => {
    const base = {
      ...createInitialAgentContext({ model: MODEL }),
      pendingToolCalls: [
        { id: 'tc-1', name: 'read', arguments: {} },
        { id: 'tc-2', name: 'read', arguments: {} },
      ],
    };
    const out: ToolCallResult = {
      toolCallId: 'tc-1',
      name: 'read',
      ok: true,
      outcome: 'completed',
      text: 'body',
      durationMs: 1,
    };
    expect(handleToolDone(base, out)).toMatchObject({ target: 'executingTools', reenter: true });
    expect(handleToolDone({ ...base, queuedSteering: ['Stop reading'] }, out)).toMatchObject({
      target: 'checkingModel',
      context: { pendingToolCalls: [], queuedSteering: [], toolCallsExecuted: 1 },
    });
    expect(
      handleToolDone(
        { ...base, pendingToolCalls: [{ id: 'tc-1', name: 'read', arguments: {} }] },
        out,
      ).target,
    ).toBe('checkingModel');
  });
});
