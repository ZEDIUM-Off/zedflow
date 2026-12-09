import { describe, expect, test } from 'vite-plus/test';
import type { ModelCallDelta } from '../actors/types.ts';
import { RequestAssembler } from '../request/assemble.ts';
import { ScriptedModelCaller } from './scripted-model-caller.ts';

describe('ScriptedModelCaller', () => {
  test('plays back static and functional scripted steps, emits deltas, and tracks calls', async () => {
    const caller = new ScriptedModelCaller([{ text: 'first' }]).enqueue((input, index) => ({
      text: `second-${String(index)}`,
      modelRef: typeof input.modelRef === 'string' ? input.modelRef : input.modelRef.id,
    }));
    const deltas: ModelCallDelta[] = [];
    const req = new RequestAssembler().assemble();

    const first = await caller.call(
      { modelRef: 'fake/m1', request: req },
      { onDelta: (d) => deltas.push(d) },
    );
    const second = await caller.call({ modelRef: { provider: 'fake', id: 'm2' }, request: req });

    expect(first.text).toBe('first');
    expect(first.usage).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 15,
      costUsd: 0,
    });
    expect(second.text).toBe('second-1');
    expect(deltas).toEqual([{ type: 'text_delta', delta: 'first' }]);
    expect(caller.calls).toHaveLength(2);
    await expect(caller.call({ modelRef: 'fake/m1', request: req })).rejects.toThrow(/exhausted/);
  });
});
