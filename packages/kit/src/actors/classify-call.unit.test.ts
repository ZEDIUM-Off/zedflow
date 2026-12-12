import { describe, expect, test } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { z } from 'zod';
import { ScriptedModelCaller } from '../testing/scripted-model-caller.ts';
import { createClassifyCallActor, ModelClassifyCaller } from './classify-call.ts';

describe('ModelClassifyCaller & createClassifyCallActor', () => {
  test('classifies structured JSON responses and validates allowed labels', async () => {
    const modelCaller = new ScriptedModelCaller([
      { text: '{"label":"bug","confidence":0.92,"reasoning":"Mentions stack trace"}' },
    ]);
    const caller = new ModelClassifyCaller(modelCaller);
    const logic = createClassifyCallActor(caller, { allowedLabels: ['bug', 'feature'] as const });
    const actor = createActor(logic, {
      input: {
        modelRef: 'fake/model',
        prompt: 'App crashed with stack trace',
        labels: ['bug', 'feature'],
        context: { severity: 'high' },
      },
    });
    actor.start();

    const result = await toPromise(actor);
    expect(result.label).toBe('bug');
    expect(result.confidence).toBe(0.92);
    expect(result.reasoning).toBe('Mentions stack trace');
    expect(result.usage?.totalTokens).toBe(15);
  });

  test('falls back to plain label text and enforces Zod schema validation', async () => {
    const modelCaller = new ScriptedModelCaller([{ text: 'feature' }]);
    const caller = new ModelClassifyCaller(modelCaller);
    const schema = z.object({
      label: z.enum(['bug', 'feature']),
      raw: z.string(),
      modelRef: z.string(),
    });
    const logic = createClassifyCallActor(caller, { schema });
    const actor = createActor(logic, {
      input: { modelRef: 'fake/model', prompt: 'Add dark mode', labels: ['bug', 'feature'] },
    });
    actor.start();

    const result = await toPromise(actor);
    expect(result.label).toBe('feature');
  });

  test('rejects labels outside allowedLabels', async () => {
    const logic = createClassifyCallActor({
      classify: async () => ({ label: 'unknown', raw: 'unknown', modelRef: 'fake/model' }),
    });
    const actor = createActor(logic, {
      input: { modelRef: 'fake/model', prompt: 'Hi', labels: ['bug', 'feature'] },
    });
    actor.start();

    await expect(toPromise(actor)).rejects.toThrow(/not in allowed labels/i);
  });
});
