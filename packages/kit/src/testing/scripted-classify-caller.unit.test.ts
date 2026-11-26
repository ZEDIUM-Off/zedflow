import { describe, expect, test } from 'vite-plus/test';
import { ScriptedClassifyCaller } from './scripted-classify-caller.ts';

describe('ScriptedClassifyCaller', () => {
  test('returns scripted classification labels, records calls, and errors when exhausted', async () => {
    const caller = new ScriptedClassifyCaller([{ label: 'urgent', confidence: 0.9 }]).enqueue(
      (input) => ({ label: input.labels[0] ?? 'other', reasoning: 'fallback' }),
    );

    const first = await caller.classify({
      modelRef: 'fake/clf',
      prompt: 'Server down',
      labels: ['urgent', 'normal'],
    });
    const second = await caller.classify({
      modelRef: { provider: 'fake', id: 'clf' },
      prompt: 'Question',
      labels: ['normal'],
    });

    expect(first.label).toBe('urgent');
    expect(first.confidence).toBe(0.9);
    expect(second.label).toBe('normal');
    expect(caller.calls).toHaveLength(2);
    await expect(
      caller.classify({ modelRef: 'fake/clf', prompt: 'Extra', labels: ['a'] }),
    ).rejects.toThrow(/exhausted/);
  });
});
