import { connectRun, type RunUpdate, type ZedflowClient } from '@zf/client';
import { codeCall, createFakeKitActors, createProjectModule } from '@zf/kit';
import { createActor, toPromise } from 'xstate';
import { expect, test, onTestFinished } from 'vite-plus/test';
import { openProject, exposedHost } from '../../src/index.ts';
import { peer, project } from './fixtures.ts';

const start = async (client: ZedflowClient) => {
  if (!client.start) {
    throw new Error('Start missing');
  }
  const { projectId, runId } = await client.start({
    projectId: 'project',
    machineId: 'agent',
    requestId: 'start',
  });
  const target = { projectId, runId };
  await expect.poll(async () => (await client.read(target)).status).toBe('waiting');
  return target;
};

const secret = 'private-marker';
const source = `export default {modelCatalog:{models:['anthropic/claude-sonnet-4-6','anthropic/claude-haiku-4-5']}};`;
const gate = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, promise };
};
const scripted = () => {
  const { promise, release } = gate();
  const fake = createFakeKitActors({
    modelResponses: [
      async () => {
        await promise;
        return {
          thinking: secret,
          toolCalls: [{ id: 'one', name: 'codemode', arguments: { source: 'return 42;' } }],
        };
      },
      {
        text: 'Answer',
        deltas: [
          { type: 'thinking_delta', delta: secret },
          { type: 'text_delta', delta: 'Answer' },
        ],
      },
    ],
  });
  return { fake, release };
};

const verifyUpdates = (updates: RunUpdate[]) => {
  expect(updates).toContainEqual({
    type: 'emitted',
    event: { type: 'model.delta', text: 'Answer' },
  });
  expect(updates).toContainEqual({
    type: 'emitted',
    event: expect.objectContaining({ type: 'code.progress', phase: 'running' }) as unknown,
  });
  expect(JSON.stringify(updates)).not.toContain(secret);
};

test('agent streams across CodeCall, two clients, an in-flight model change and a reconnect', async () => {
  const { fake, release } = scripted();
  const base = await project(source);
  const options = {
    ...base,
    env: { ANTHROPIC_API_KEY: 'test-anthropic-key' },
    structure: true,
    kitActors: fake.actors,
  };
  const host = await openProject(options);
  const client = await peer(exposedHost(host, { allowControl: true, allowStart: true }));
  const target = await start(client);
  const reader = await peer(exposedHost(host, {}));
  const connection = await connectRun(reader, target);
  onTestFinished(connection.disconnect);
  expect(reader.send).toBeUndefined();
  expect(connection.view.get()).toMatchObject({ interactive: false, events: [] });
  const updates: RunUpdate[] = [];
  const stop = await client.subscribe(target, (event) => updates.push(event));
  onTestFinished(stop);
  const send = (type: string, payload: object) =>
    client.send?.({ ...target, requestId: type, event: { type, ...payload } });
  await expect(send('SET_TOOLS', { tools: [] })).rejects.toThrow();
  expect(await send('PROMPT', { text: secret })).toMatchObject({ persisted: true });
  await expect.poll(() => fake.modelCaller.calls.length).toBe(1);
  expect(await send('SET_MODEL', { model: 'anthropic/claude-haiku-4-5' })).toMatchObject({
    persisted: true,
  });
  await expect.poll(() => connection.view.get().data['model']).toBe('anthropic/claude-haiku-4-5');
  connection.disconnect();
  release();
  await expect
    .poll(async () => (await client.read(target)).status, { timeout: 10000 })
    .toBe('waiting');
  verifyUpdates(updates);
  expect(fake.modelCaller.calls.map((c) => c.modelRef)).toEqual([
    'anthropic/claude-sonnet-4-6',
    'anthropic/claude-haiku-4-5',
  ]);
  const reconnected = await connectRun(reader, target);
  onTestFinished(reconnected.disconnect);
  expect(reconnected.view.get().data).toMatchObject({
    lastReply: 'Answer',
    turnCount: 1,
    lastExecution: { ordinal: 1, ok: true },
  });
  expect((await (await openProject(options)).read(target)).data).toEqual(
    reconnected.view.get().data,
  );
}, 15000);

test('the real agent menu obeys fixed selection and never includes credentials or disabled entries', async () => {
  const apiKey = 'sk-ant-fixed-secret';
  const host = await openProject({
    ...(await project(`export default {modelSelection:'fixed'};`)),
    env: { ANTHROPIC_API_KEY: apiKey },
    kitActors: createFakeKitActors().actors,
  });
  const remote = await peer(host);
  const target = await start(remote);
  const result = await remote.query?.({ ...target, name: 'models', limit: 10 });
  expect(result?.items).toEqual([
    { provider: 'anthropic', id: 'claude-sonnet-4-6', name: expect.any(String) as unknown },
  ]);
  expect(JSON.stringify(result)).not.toContain(apiKey);
  const event = { type: 'SET_MODEL', model: 'anthropic/claude-haiku-4-5' };
  expect(await remote.send?.({ ...target, requestId: 'restricted', event })).toMatchObject({
    checkResult: { status: 'rejected' },
  });
  expect((await remote.read(target)).data['model']).toBe('anthropic/claude-sonnet-4-6');
});

test('a temporary program controls only a granted event on a durable run via ZCP', async () => {
  const remote = await peer(
    await openProject({ ...(await project()), kitActors: createFakeKitActors().actors }),
  );
  const { runId, projectId } = await start(remote);
  const zedflow = createProjectModule(remote, {
    projectId,
    runIds: [runId],
    commands: { [runId]: ['SET_THINKING'] },
  });
  const program = `import {zedflow} from 'zf:sdk';
 const runId='${runId}';
 const result=await zedflow.runs.send({runId,requestId:'thinking',event:{type:'SET_THINKING',thinking:'low'}});
 const view=await zedflow.runs.waitFor({runId,status:'waiting',timeoutMs:3000});
 return [result.persisted, view.data['thinking']];`;
  const logic = codeCall.configure({ modules: { zedflow } });
  const result = await toPromise(
    createActor(logic, {
      input: { name: 'codemode', toolCallId: 'one', arguments: { source: program } },
    }).start(),
  );
  expect(result.output, result.error).toEqual([true, 'low']);
}, 10000);
