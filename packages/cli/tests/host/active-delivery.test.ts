import { afterEach, describe, expect, test } from 'vite-plus/test';
import type { ClientDefinition, RunUpdate } from '@zf/client';
import { createFakeKitActors, type ScriptedModelResponse } from '@zf/kit';
import { cleanup, counterDefinition, fixture, requireRun } from './fixtures.ts';

const source = `
import { createMachine } from 'xstate';
import { modelCall } from '@zf/kit';
const worker = createMachine({
  id: 'worker', initial: 'working', context: { count: 0, secret: 'private-context' },
  on: { ADD: ({ context }) => ({ context: { ...context, count: context.count + 1 } }) },
  states: {
    working: { invoke: { id: 'model', src: 'modelCall',
      input: { modelRef: 'fake/offline', request: { systemPrompt: '', messages: [], tools: [], provenance: [] } },
      onDone: () => ({ target: 'waiting' }) } },
    waiting: {}
  }
}).provide({ actors: { modelCall } });
export default { machines: { worker } };
`;

const definition: ClientDefinition = {
  ...counterDefinition,
  contract: { id: 'worker', version: 1, events: { ADD: {} }, queries: [] },
  emitted: (event) => {
    if (
      typeof event !== 'object' ||
      event === null ||
      !('type' in event) ||
      event.type !== 'model.delta' ||
      !('delta' in event)
    ) {
      return undefined;
    }
    const delta = event.delta;
    return typeof delta === 'object' &&
      delta !== null &&
      'type' in delta &&
      delta.type === 'text_delta' &&
      'delta' in delta &&
      typeof delta.delta === 'string'
      ? { type: 'model.delta', text: delta.delta }
      : undefined;
  },
};

const gate = () => {
  const callbacks = { release: (_response: ScriptedModelResponse): void => undefined };
  const promise = new Promise<ScriptedModelResponse>((resolve) => {
    callbacks.release = resolve;
  });
  return { promise, release: callbacks.release };
};

const firstResponse: ScriptedModelResponse = {
  text: 'first-text',
  thinking: 'private-thinking',
  deltas: [
    { type: 'thinking_delta', delta: 'private-thinking' },
    { type: 'text_delta', delta: 'first-text' },
  ],
};

afterEach(cleanup);

describe('host active delivery', () => {
  test('delivers live events during pending fake effects and projects actual model.delta per run', async () => {
    const first = gate();
    const second = gate();
    const fake = createFakeKitActors({
      modelResponses: [() => first.promise, () => second.promise],
    });
    const { host } = await fixture({
      source,
      actors: fake.actors,
      definitions: { worker: definition },
    });
    const one = requireRun(
      await host.start?.({ projectId: 'project', machineId: 'worker', requestId: 'one' }),
    );
    expect(one.status).toBe('running');
    const target = { projectId: 'project', runId: one.runId };
    const updates: RunUpdate[] = [];
    const stop = await host.subscribe(target, (update) => updates.push(update));
    const two = requireRun(
      await host.start?.({ projectId: 'project', machineId: 'worker', requestId: 'two' }),
    );
    const other: RunUpdate[] = [];
    const stopOther = await host.subscribe({ projectId: 'project', runId: two.runId }, (update) =>
      other.push(update),
    );
    expect(
      await host.send?.({ ...target, requestId: 'active', event: { type: 'ADD' } }),
    ).toMatchObject({ status: 'applied', persisted: true });
    expect((await host.read(target)).data).toEqual({ count: 1 });
    expect(fake.modelCaller.calls).toHaveLength(2);
    first.release(firstResponse);
    await expect
      .poll(() => updates.filter((update) => update.type === 'emitted'))
      .toEqual([{ type: 'emitted', event: { type: 'model.delta', text: 'first-text' } }]);
    expect(other.filter((update) => update.type === 'emitted')).toEqual([]);
    second.release({ text: 'second-text' });
    await expect
      .poll(() => other.filter((update) => update.type === 'emitted'))
      .toEqual([{ type: 'emitted', event: { type: 'model.delta', text: 'second-text' } }]);
    await expect.poll(async () => (await host.read(target)).status).toBe('waiting');
    expect(JSON.stringify(updates)).not.toContain('private-thinking');
    expect(JSON.stringify(updates)).not.toContain('private-context');
    stop();
    stopOther();
  });

  test('projection failure rejects start instead of stranding its first checkpoint promise', async () => {
    const broken = {
      ...counterDefinition,
      project: (): never => {
        throw new Error('projection failed');
      },
    };
    const { host } = await fixture({ definitions: { counter: broken } });
    await expect(
      host.start?.({ projectId: 'project', machineId: 'counter', requestId: 'broken' }),
    ).rejects.toThrow('projection failed');
  });
});
