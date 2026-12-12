import { describe, expect, expectTypeOf, test } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { z } from 'zod';
import { defineTool } from '@zf/tools';
import {
  createFakeKitActors,
  createModelCallClient,
  createToolCallClient,
  createClassifyCallClient,
  createImageCallClient,
  createCodeCallClient,
  createStoreClient,
  defineActorClient,
  defineStore,
  modelCallClient,
  toolCallClient,
  codeCallClient,
  classifyCallClient,
  imageCallClient,
} from '../index.ts';

const request = { systemPrompt: 'private', messages: [], tools: [], provenance: [] };
const fakeActors = () =>
  createFakeKitActors({
    modelResponses: [
      {
        text: 'private answer',
        thinking: 'secret thought',
        toolCalls: [{ id: 'secret', name: 'secret', arguments: {} }],
      },
    ],
    toolHandlers: { hidden: () => ({ text: 'private tool output', output: { token: 'secret' } }) },
    classifyResponses: [{ label: 'private-label', reasoning: 'hidden rationale', raw: 'private' }],
    imageResponses: [{ text: 'private text', images: [{ data: 'secret', mimeType: 'image/png' }] }],
  });

const progress = z.object({
  type: z.literal('code.progress'),
  phase: z.enum(['checking', 'running']),
  entry: z.string(),
});
const projection = defineActorClient({
  id: 'code-progress',
  version: 1,
  snapshot: z.object({ status: z.enum(['active', 'done', 'error', 'stopped']) }),
  state: ({ status }) => status,
  status: ({ status }) => status,
  project: () => ({}),
  events: {},
  emitted: (event) => {
    const result = progress.safeParse(event);
    return result.success ? result.data : undefined;
  },
});

describe('native kit clients', () => {
  test('ModelCall is readonly metadata with live/stored parity and typed optional fields', async () => {
    const actor = createActor(fakeActors().actors.modelCall, {
      input: { modelRef: 'fake/chat', request },
    });
    const client = createModelCallClient(actor);
    expectTypeOf(client.data.get().modelRef).toEqualTypeOf<string | undefined>();
    expect(client.data.get()).toEqual({});
    actor.start();
    await toPromise(actor);
    expect(client.data.get()).toMatchObject({ modelRef: 'fake/chat', stopReason: 'toolUse' });
    expect(modelCallClient.project(actor.getPersistedSnapshot())).toEqual(client.data.get());
    expect(JSON.stringify(client.snapshot.get())).not.toMatch(/private|secret|thinking|toolCalls/);
    expect(client.check as unknown).toBeTypeOf('function');
    expect(() => modelCallClient.parseEvent({ type: 'CANCEL' })).toThrow(/Undeclared/);
  });

  test('ToolCall, ClassifyCall and ImageCall never disclose raw outputs, requests or application labels', async () => {
    const { actors } = fakeActors();
    const tool = createActor(actors.toolCall, {
      input: { name: 'hidden', toolCallId: 'private', arguments: { secret: true } },
    });
    const classify = createActor(actors.classifyCall, {
      input: { modelRef: 'fake/chat', prompt: 'private', labels: ['private-label'] },
    });
    const image = createActor(actors.imageCall, {
      input: { modelRef: 'fake/image', prompt: 'private' },
    });
    const clients = [
      createToolCallClient(tool),
      createClassifyCallClient(classify),
      createImageCallClient(image),
    ];
    await Promise.all([
      toPromise(tool.start()),
      toPromise(classify.start()),
      toPromise(image.start()),
    ]);
    expect(clients[0]?.data.get()).toMatchObject({ ok: true, outcome: 'completed' });
    for (const client of clients) {
      expect(JSON.stringify(client.snapshot.get())).not.toMatch(
        /private|secret|reasoning|images|arguments/,
      );
    }
    expect(toolCallClient.project(tool.getPersistedSnapshot())).toEqual(clients[0]?.data.get());
    expect(classifyCallClient.project(classify.getPersistedSnapshot())).toEqual(
      clients[1]?.data.get(),
    );
    expect(imageCallClient.project(image.getPersistedSnapshot())).toEqual(clients[2]?.data.get());
  });

  test('authors explicitly project CodeCall progress while nested tools execute without output disclosure', async () => {
    const tool = defineTool({
      name: 'count',
      description: 'Offline count',
      replay: 'safe',
      input: z.object({}),
      output: z.number(),
      run: () => 42,
    });
    const { actors } = createFakeKitActors({ tools: [tool] });
    const actor = createActor(actors.codeCall, {
      input: {
        name: 'codemode',
        toolCallId: 'secret',
        arguments: { source: 'return await tools.count({})' },
      },
    });
    const phases: string[] = [];
    const release = projection
      .connect(actor)
      .emitted.on('code.progress', ({ phase }) => phases.push(phase));
    const client = createCodeCallClient(actor);
    const result = await toPromise(actor.start());
    expect(result.output, result.error).toBe(42);
    expect(phases).toEqual(['checking', 'running']);
    expect(client.data.get()).toMatchObject({
      ok: true,
      outcome: 'completed',
      revision: result.revision,
    });
    expect(codeCallClient.project(actor.getPersistedSnapshot())).toEqual(client.data.get());
    expect(JSON.stringify(client.data.get())).not.toMatch(/secret|source|output|count/);
    release();
  });

  test('the native Store default discloses lifecycle only', () => {
    const actor = createActor(defineStore({ context: { secret: 'private' }, on: {} })).start();
    expect(createStoreClient(actor).data.get()).toEqual({});
    actor.stop();
  });
});

test('native observation leaves toPromise rejection and parent onError ownership intact', async () => {
  const { createModelCallActor } = await import('../actors/model-call.ts');
  const { setup } = await import('xstate');
  const failure = new Error('offline model failure');
  const modelCall = createModelCallActor({
    call: async () => {
      throw failure;
    },
  });
  const input = { modelRef: 'fake/chat', request };
  const actor = createActor(modelCall, { input });
  const statuses: string[] = [];
  const release = createModelCallClient(actor).status.subscribe((status) => statuses.push(status));
  const result = toPromise(actor);
  actor.start();
  await expect(result).rejects.toBe(failure);
  expect(statuses).toEqual(['active', 'error']);
  release();

  const parentLogic = setup({ actors: { modelCall } }).createMachine({
    initial: 'calling',
    states: {
      calling: {
        invoke: { id: 'call', src: 'modelCall', input, onError: () => ({ target: 'caught' }) },
      },
      caught: { type: 'final' },
    },
  });
  const parent = createActor(parentLogic).start();
  const child = parent.getSnapshot().children['call'];
  if (!child) {
    throw new Error('Missing invoked modelCall');
  }
  const childStatuses: string[] = [];
  const releaseChild = createModelCallClient(child).status.subscribe((status) =>
    childStatuses.push(status),
  );
  await toPromise(parent);
  expect(parent.getSnapshot().value).toBe('caught');
  expect(childStatuses).toEqual(['active', 'error']);
  releaseChild();
  // XState reports unhandled errors on timers; let the test runner observe any regression.
  await new Promise((resolve) => setTimeout(resolve, 20));
});
