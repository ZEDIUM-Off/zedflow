import { agentClientDefinition, agentMachine, agentPackage } from './index.ts';
import { bindKitActors, createFakeKitActors } from '@zf/kit';
import { type ModelCatalog } from '@zf/ai';
import { expect, test } from 'vite-plus/test';
import { createActor, waitFor } from 'xstate';

const catalog: ModelCatalog = {
  list: () => [],
  listProviders: () => [],
  resolve: (ref) => {
    if (ref !== 'fake/chat') {
      throw new Error('Unavailable');
    }
    return { provider: 'fake', id: 'chat', name: 'Chat', type: 'chat', enabled: true };
  },
};

test('is exported and attached to every configured definition and machine package', () => {
  const configured = agentMachine.configure({ model: 'fake/chat', catalog });
  expect(configured.client).toBe(agentClientDefinition);
  expect(configured.configure({ thinking: 'low' }).client).toBe(agentClientDefinition);
  expect(agentMachine.client).toBe(agentClientDefinition);
  expect(agentPackage.client).toBe(agentClientDefinition);
  expect(configured.modelCatalog).toBe(catalog);
  expect(configured.configure({ thinking: 'low' }).modelCatalog).toBe(catalog);
  const actor = createActor(configured, { input: {} }).start();
  expect(actor.getPersistedSnapshot()).not.toHaveProperty('modelCatalog');
  expect(actor.getSnapshot().context).not.toHaveProperty('catalog');
  expect(agentClientDefinition.contract).toMatchObject({ id: 'agent', version: 1 });
  actor.stop();
});

test('projects live and persisted snapshots identically without context or mutable references', async () => {
  const configured = agentMachine.configure({
    model: { provider: 'fake', id: 'chat' },
    systemPrompt: 'private system',
  });
  const fake = createFakeKitActors({
    modelResponses: [{ text: 'Approved reply', thinking: 'private thinking' }],
  });
  const actor = createActor(bindKitActors(configured, fake.actors), { input: {} }).start();
  const client = configured.client.connect(actor);
  void client.send({ type: 'PROMPT', text: 'private prompt' });
  await waitFor(actor, (snapshot) => snapshot.context.turnCount === 1 && snapshot.value === 'idle');
  expect(client.data.get()).toMatchObject({
    lastReply: 'Approved reply',
    turnCount: 1,
    thinking: 'off',
  });
  expect(agentClientDefinition.project(actor.getPersistedSnapshot())).toEqual(client.data.get());
  expect(Object.keys(client.data.get()).sort()).toEqual([
    'lastReply',
    'model',
    'thinking',
    'turnCount',
    'usage',
  ]);
  expect(JSON.stringify(client.snapshot.get())).not.toMatch(
    /private|messages|toolSpecs|systemPrompt|initialPrompt|queuedSteering/,
  );
  expect(Object.isFrozen(client.data.get().usage)).toBe(true);
  actor.stop();
});

test('allows only strict public input and event payloads, with complete event schemas', () => {
  expect(agentClientDefinition.parseInput?.({ prompt: 'Hello' })).toEqual({ prompt: 'Hello' });
  expect(agentClientDefinition.parseInput?.({})).toEqual({});
  for (const input of [
    { tools: [] },
    { messages: [] },
    { prompt: 3 },
    { systemPrompt: 'private' },
    { model: 'fake/chat' },
  ]) {
    expect(() => agentClientDefinition.parseInput?.(input)).toThrow();
  }
  for (const event of [
    { type: 'SET_TOOLS', tools: [] },
    { type: 'PROMPT', text: 3 },
    { type: 'PROMPT', text: 'ok', tools: [] },
    { type: 'STOP', extra: true },
    { type: 'SET_MODEL', model: { provider: 'fake', id: 'chat' } },
    { type: 'SET_THINKING', thinking: 'secret' },
    { type: 'SET_MODEL', model: 'not-qualified' },
  ]) {
    expect(() => agentClientDefinition.parseEvent(event)).toThrow();
  }
  expect(agentClientDefinition.parseEvent({ type: 'SET_MODEL', model: 'fake/chat' })).toEqual({
    type: 'SET_MODEL',
    model: 'fake/chat',
  });
  expect(Object.keys(agentClientDefinition.contract.events)).not.toContain('SET_TOOLS');
  expect(agentClientDefinition.contract.events['PROMPT']).toMatchObject({
    required: ['type', 'text'],
    additionalProperties: false,
    properties: { type: { const: 'PROMPT' } },
  });
});

test('validates model changes against execution catalogs as well as the public schema', () => {
  const configured = agentMachine.configure({ model: 'fake/chat', catalog });
  const actor = createActor(configured, { input: {} }).start();
  const client = configured.client.connect(actor);
  expect(client.check({ type: 'SET_MODEL', model: 'fake/missing' })).toMatchObject({
    status: 'rejected',
  });
  void client.send({ type: 'SET_MODEL', model: 'fake/missing' });
  expect(client.data.get().model).toBe('fake/chat');
  actor.stop();
});

test('projects only text deltas and bounded code activity, never thoughts, calls or raw tool output', () => {
  expect(
    agentClientDefinition.emitted?.({
      type: 'model.delta',
      delta: { type: 'text_delta', delta: 'Hello' },
      secret: 'private',
    }),
  ).toEqual({ type: 'model.delta', text: 'Hello' });
  expect(
    agentClientDefinition.emitted?.({
      type: 'code.progress',
      phase: 'running',
      entry: 'scripts/001-script.ts',
      toolCallId: 'private',
    }),
  ).toEqual({ type: 'code.progress', phase: 'running', entry: 'scripts/001-script.ts' });
  for (const event of [
    { type: 'model.delta', delta: { type: 'thinking_delta', delta: 'private' } },
    { type: 'model.delta', delta: { type: 'toolcall_delta', delta: 'private' } },
    { type: 'model.delta', delta: { type: 'text_delta', delta: 3 } },
    { type: 'tool.output', chunk: 'private' },
    { type: 'code.progress', phase: 'secret', entry: 'private' },
  ]) {
    expect(agentClientDefinition.emitted?.(event)).toBeUndefined();
  }
});

test('publishes progress counts and outcomes, never queued prompts, exceptions or raw results', () => {
  const context = {
    lastReply: '',
    turnCount: 0,
    model: 'fake/chat',
    thinking: 'low',
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
    queuedSteering: ['private steering'],
    lastError: 'private error',
    lastExecution: { ordinal: 7, durationMs: 42, ok: false, output: 'private result' },
    stopReason: 'budget_exceeded',
  };
  const data = agentClientDefinition.project({ status: 'done', value: 'stopped', context });
  expect(data).toMatchObject({
    pendingCount: 1,
    turnFailed: true,
    stopReason: 'budget_exceeded',
    lastExecution: { ordinal: 7, durationMs: 42, ok: false },
  });
  expect(JSON.stringify(data)).not.toContain('private');
});

test('clears a previous failure on every new prompt before publishing another outcome', async () => {
  const failure = { stopReason: 'error', errorMessage: 'private' } as const;
  const fake = createFakeKitActors({ modelResponses: [failure, failure, { text: 'recovered' }] });
  const actor = createActor(bindKitActors(agentMachine, fake.actors), { input: {} }).start();
  const client = agentClientDefinition.connect(actor);
  for (const text of ['one', 'two', 'three']) {
    actor.send({ type: 'PROMPT', text });
    expect(client.data.get()).not.toHaveProperty('turnFailed');
    await waitFor(actor, (snapshot) => snapshot.value === 'idle');
    expect(Boolean(client.data.get().turnFailed)).toBe(text !== 'three');
    expect(JSON.stringify(client.data.get())).not.toContain('private');
  }
  expect(client.data.get().lastReply).toBe('recovered');
  actor.stop();
});
