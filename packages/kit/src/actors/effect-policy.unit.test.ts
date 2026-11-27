import { defineTool, ToolRegistry } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import { createActor, createAsyncLogic } from 'xstate';
import { z } from 'zod';
import { createClassifyCallActor } from './classify-call.ts';
import { createKitEffectPolicyResolver } from './effect-policy.ts';
import { createImageCallActor } from './image-call.ts';
import { createModelCallActor } from './model-call.ts';
import { createToolCallActor } from './tool-call.ts';
import { assertJsonSerializable, type ToolCallInput, type ToolCallResult } from './types.ts';

const createNeverSettlingPromise = <T>(): Promise<T> => new Promise<T>(() => undefined);

describe('createKitEffectPolicyResolver', () => {
  test('marks modelCall, classifyCall, and imageCall as safe', () => {
    const resolver = createKitEffectPolicyResolver();
    const modelActor = createActor(
      createModelCallActor({ call: () => createNeverSettlingPromise() }),
      {
        input: {
          modelRef: 'fake/chat',
          request: { systemPrompt: '', messages: [], tools: [], provenance: [] },
        },
      },
    );
    const classifyActor = createActor(
      createClassifyCallActor({ classify: () => createNeverSettlingPromise() }),
      { input: { modelRef: 'fake/chat', prompt: 'hi', labels: ['a', 'b'] } },
    );
    const imageActor = createActor(
      createImageCallActor({ call: () => createNeverSettlingPromise() }),
      { input: { modelRef: 'fake/img', prompt: 'draw' } },
    );

    expect(resolver(modelActor)).toEqual({ policy: 'safe' });
    expect(resolver(classifyActor)).toEqual({ policy: 'safe' });
    expect(resolver(imageActor)).toEqual({ policy: 'safe' });
  });

  test('resolves toolCall policy from ToolRegistry and defaults conservatively to unsafe', () => {
    const registry = new ToolRegistry();
    registry.register(
      defineTool({
        name: 'read_doc',
        description: 'Reads a doc',
        schema: z.object({}),
        replay: 'safe',
        run: () => 'ok',
      }),
      'project',
    );
    registry.register(
      defineTool({
        name: 'deploy_app',
        description: 'Deploys an app',
        schema: z.object({}),
        replay: 'unsafe',
        run: () => 'deployed',
      }),
      'project',
    );

    const resolver = createKitEffectPolicyResolver(registry);
    const toolLogic = createToolCallActor({ execute: () => createNeverSettlingPromise() });

    const safeActor = createActor(toolLogic, {
      input: { toolCallId: 'tc-1', name: 'read_doc', arguments: {} },
    });
    const unsafeActor = createActor(toolLogic, {
      input: { toolCallId: 'tc-2', name: 'deploy_app', arguments: {} },
    });
    const unknownActor = createActor(toolLogic, {
      input: { toolCallId: 'tc-3', name: 'unregistered', arguments: {} },
    });

    expect(resolver(safeActor)?.policy).toBe('safe');
    expect(resolver(unsafeActor)?.policy).toBe('unsafe');
    expect(resolver(unknownActor)?.policy).toBe('unsafe');
    expect(createKitEffectPolicyResolver()(safeActor)?.policy).toBe('unsafe');
  });

  test('formats interrupted and restart_limit ToolCallResults with partial output', () => {
    const resolver = createKitEffectPolicyResolver();
    const toolLogic = createToolCallActor({ execute: () => createNeverSettlingPromise() });
    const actor = createActor(toolLogic, {
      input: { toolCallId: 'tc-9', name: 'deploy_app', arguments: {} },
    });
    const resolution = resolver(actor);
    expect(resolution?.formatInterrupted).toBeDefined();

    const interrupted = resolution?.formatInterrupted?.({
      actor,
      effectKey: 'eff-1',
      reason: 'interrupted',
      attempts: 1,
      partialOutput: 'step 1 complete\n',
    }) as ToolCallResult;
    assertJsonSerializable(interrupted);
    expect(interrupted).toEqual({
      toolCallId: 'tc-9',
      name: 'deploy_app',
      ok: false,
      outcome: 'interrupted',
      text: 'step 1 complete\n',
      error: 'Tool "deploy_app" was interrupted by a restart and may have partially run.',
      durationMs: 0,
    });

    const restartLimit = resolution?.formatInterrupted?.({
      actor,
      effectKey: 'eff-2',
      reason: 'restart_limit',
      attempts: 3,
      partialOutput: 'retrying...',
    }) as ToolCallResult;
    assertJsonSerializable(restartLimit);
    expect(restartLimit).toEqual({
      toolCallId: 'tc-9',
      name: 'deploy_app',
      ok: false,
      outcome: 'restart_limit',
      text: 'retrying...',
      error: 'Tool "deploy_app" reached restart limit (3 attempts).',
      durationMs: 0,
    });
  });

  test('falls back to unknown tool metadata when snapshot input lacks toolCallId or name', () => {
    const resolver = createKitEffectPolicyResolver();
    const toolLogic = createToolCallActor({ execute: () => createNeverSettlingPromise() });
    const missingInputActor = createActor(toolLogic, {
      input: {} as unknown as ToolCallInput,
    });
    const fallbackResult = resolver(missingInputActor)?.formatInterrupted?.({
      actor: missingInputActor,
      effectKey: 'eff-3',
      reason: 'interrupted',
      attempts: 1,
      partialOutput: '',
    }) as ToolCallResult;
    expect(fallbackResult.toolCallId).toBe('unknown');
    expect(fallbackResult.name).toBe('unknown');
  });

  test('returns undefined for non-kit actors', () => {
    const resolver = createKitEffectPolicyResolver();
    const customActor = createActor(
      createAsyncLogic({ id: 'customTask', run: async () => 'done' }),
    );
    const unnamedActor = createActor(createAsyncLogic({ run: async () => 'done' }));

    expect(resolver(customActor)).toBeUndefined();
    expect(resolver(unnamedActor)).toBeUndefined();
  });
});
