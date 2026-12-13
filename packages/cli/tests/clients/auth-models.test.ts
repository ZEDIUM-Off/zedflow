import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AuthFileStorage } from '@zf/ai';
import type { ZedflowClient } from '@zf/client';
import { agentClientDefinition } from '@zf/machines/agent';
import { createFakeKitActors } from '@zf/kit';
import { expect, test } from 'vite-plus/test';
import { openProject } from '../../src/index.ts';
import { peer, project } from './fixtures.ts';

interface ModelItem {
  readonly provider: string;
  readonly id: string;
  readonly name: string;
}

const startAgent = async (client: ZedflowClient) => {
  if (!client.start) {
    throw new Error('Expected start capability');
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

const listModels = async (
  client: ZedflowClient,
  target: { readonly projectId: string; readonly runId: string },
): Promise<readonly ModelItem[]> => {
  const page = await client.query?.({ ...target, name: 'models', limit: 500 });
  return (page?.items ?? []) as readonly ModelItem[];
};

test('starts idle with no credentials, exposes empty choices, and rejects SET_MODEL privately', async () => {
  const base = await project();
  const host = await openProject({ ...base, kitActors: createFakeKitActors().actors });
  const remote = await peer(host);
  const target = await startAgent(remote);

  expect(await listModels(remote, target)).toEqual([]);
  const event = { type: 'SET_MODEL', model: 'openai/gpt-4o' };
  const checked = await remote.check?.({ ...target, event });
  expect(checked).toEqual({
    status: 'rejected',
    rejections: [{ source: 'machine', reasons: [{ type: 'rejected' }] }],
  });
  const sent = await remote.send?.({ ...target, requestId: 'deny-unauth', event });
  expect(sent).toEqual({
    status: 'rejected',
    persisted: false,
    checkResult: {
      status: 'rejected',
      rejections: [{ source: 'machine', reasons: [{ type: 'rejected' }] }],
    },
  });
  expect((await remote.read(target)).data['model']).toBe('anthropic/claude-sonnet-4-6');
});

test('limits models query and SET_MODEL to authenticated providers with strictly public metadata', async () => {
  const secretKey = 'sk-openai-private-marker';
  const base = await project();
  const host = await openProject({
    ...base,
    env: { OPENAI_API_KEY: secretKey },
    kitActors: createFakeKitActors().actors,
  });
  const remote = await peer(host);
  const target = await startAgent(remote);

  const items = await listModels(remote, target);
  expect(items.length).toBeGreaterThan(0);
  expect(items.every((item) => item.provider === 'openai')).toBe(true);
  expect(items.every((item) => Object.keys(item).sort().join(',') === 'id,name,provider')).toBe(
    true,
  );
  expect(JSON.stringify(items)).not.toContain(secretKey);

  const allowed = { type: 'SET_MODEL', model: 'openai/gpt-4o' };
  const denied = { type: 'SET_MODEL', model: 'anthropic/claude-haiku-4-5' };
  expect(await remote.check?.({ ...target, event: allowed })).toEqual({ status: 'unknown' });
  expect(await remote.check?.({ ...target, event: denied })).toMatchObject({ status: 'rejected' });
  expect(await remote.send?.({ ...target, requestId: 'allow', event: allowed })).toMatchObject({
    status: 'applied',
    persisted: true,
  });
  expect((await remote.read(target)).data['model']).toBe('openai/gpt-4o');
  expect(await remote.send?.({ ...target, requestId: 'deny', event: denied })).toMatchObject({
    status: 'rejected',
    persisted: false,
  });
  expect((await remote.read(target)).data['model']).toBe('openai/gpt-4o');
});

const checkModel = (
  client: ZedflowClient,
  target: { readonly projectId: string; readonly runId: string },
  model: string,
) => client.check?.({ ...target, event: { type: 'SET_MODEL', model } });

const sendModel = (
  client: ZedflowClient,
  target: { readonly projectId: string; readonly runId: string },
  requestId: string,
  model: string,
) => client.send?.({ ...target, requestId, event: { type: 'SET_MODEL', model } });

test('checks authenticated and unauthenticated SET_MODEL during a live turn', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fake = createFakeKitActors({
    modelResponses: [
      async () => {
        await gate;
        return { text: 'done' };
      },
    ],
  });
  const host = await openProject({
    ...(await project()),
    env: { OPENAI_API_KEY: 'sk-live-turn' },
    kitActors: fake.actors,
  });
  const target = await startAgent(host);
  await host.send?.({ ...target, requestId: 'prompt', event: { type: 'PROMPT', text: 'hi' } });
  await expect.poll(() => fake.modelCaller.calls.length).toBe(1);

  const rejected = {
    status: 'rejected',
    rejections: [{ source: 'machine', reasons: [{ type: 'rejected' }] }],
  };
  expect(await checkModel(host, target, 'openai/gpt-4o')).toEqual({ status: 'accepted' });
  expect(await checkModel(host, target, 'anthropic/claude-haiku-4-5')).toEqual(rejected);
  expect(await sendModel(host, target, 'live-deny', 'anthropic/claude-haiku-4-5')).toEqual({
    status: 'rejected',
    persisted: false,
    checkResult: rejected,
  });
  expect(await sendModel(host, target, 'live-allow', 'openai/gpt-4o')).toMatchObject({
    status: 'applied',
    persisted: true,
  });

  release();
  await expect.poll(async () => (await host.read(target)).status).toBe('waiting');
  expect((await host.read(target)).data['model']).toBe('openai/gpt-4o');
});

test('reflects live auth.json login and logout updates without restarting the host', async () => {
  const base = await project();
  const auth = new AuthFileStorage(join(base.cwd, '.zedflow', 'auth.json'));
  const host = await openProject({ ...base, kitActors: createFakeKitActors().actors });
  const target = await startAgent(host);

  expect(await listModels(host, target)).toEqual([]);
  const event = { type: 'SET_MODEL', model: 'openai/gpt-4o' };
  expect(await host.send?.({ ...target, requestId: 'before-login', event })).toMatchObject({
    status: 'rejected',
    persisted: false,
  });

  await auth.set('openai', { type: 'api_key', key: 'sk-live-login' });
  const afterLogin = await listModels(host, target);
  expect(afterLogin.some((m) => m.provider === 'openai' && m.id === 'gpt-4o')).toBe(true);
  expect(await host.send?.({ ...target, requestId: 'after-login', event })).toMatchObject({
    status: 'applied',
    persisted: true,
  });

  await auth.remove('openai');
  expect(await listModels(host, target)).toEqual([]);
  const next = { type: 'SET_MODEL', model: 'openai/gpt-4.1' };
  expect(await host.send?.({ ...target, requestId: 'after-logout', event: next })).toMatchObject({
    status: 'rejected',
    persisted: false,
  });
  expect((await host.read(target)).data['model']).toBe('openai/gpt-4o');
});

test('supports OAuth filterModels without network refresh and honors profile/machine auth bindings', async () => {
  const base = await project(`export default { authProfile: 'work' };`);
  const auth = new AuthFileStorage(join(base.cwd, '.zedflow', 'auth.json'));
  await auth.set('github-copilot@work', {
    type: 'oauth',
    access: 'gh-secret-access',
    refresh: 'gh-secret-refresh',
    expires: 1,
    availableModelIds: ['claude-haiku-4.5'],
  });
  await auth.set('openai#agent', { type: 'api_key', key: 'sk-machine-openai' });
  await auth.set('anthropic@other', { type: 'api_key', key: 'sk-other-profile' });

  const host = await openProject({ ...base, kitActors: createFakeKitActors().actors });
  const target = await startAgent(host);
  const items = await listModels(host, target);

  expect(items.filter((m) => m.provider === 'github-copilot').map((m) => m.id)).toEqual([
    'claude-haiku-4.5',
  ]);
  expect(items.some((m) => m.provider === 'openai')).toBe(true);
  expect(items.some((m) => m.provider === 'anthropic')).toBe(false);
  expect(JSON.stringify(items)).not.toMatch(/gh-secret|sk-machine|availableModelIds/u);
  expect(
    await host.send?.({
      ...target,
      requestId: 'copilot-ok',
      event: { type: 'SET_MODEL', model: 'github-copilot/claude-haiku-4.5' },
    }),
  ).toMatchObject({ status: 'applied', persisted: true });
  expect(
    await host.check?.({
      ...target,
      event: { type: 'SET_MODEL', model: 'github-copilot/claude-opus-4.8' },
    }),
  ).toMatchObject({ status: 'rejected' });
});

test('handles keyless vs keyed custom models.json providers and excludes non-chat models', async () => {
  const base = await project();
  await writeFile(
    join(base.cwd, '.zedflow', 'models.json'),
    JSON.stringify({
      providers: {
        local: {
          baseUrl: 'http://127.0.0.1:11434/v1',
          authHeader: false,
          models: [
            { id: 'chat-a', name: 'Chat A' },
            { id: 'img-a', type: 'image' },
            { id: 'cls-a', type: 'classifier' },
          ],
        },
        keyed: {
          baseUrl: 'http://127.0.0.1:9999/v1',
          models: [{ id: 'chat-b', name: 'Chat B' }],
        },
      },
    }),
  );
  const host = await openProject({ ...base, kitActors: createFakeKitActors().actors });
  const target = await startAgent(host);
  const auth = new AuthFileStorage(join(base.cwd, '.zedflow', 'auth.json'));
  await auth.set('anthropic', { type: 'api_key', key: '!echo blocked' });

  expect(await listModels(host, target)).toEqual([
    { provider: 'local', id: 'chat-a', name: 'Chat A' },
  ]);
  expect(
    await host.check?.({ ...target, event: { type: 'SET_MODEL', model: 'local/img-a' } }),
  ).toMatchObject({ status: 'rejected' });
  expect(
    await host.check?.({ ...target, event: { type: 'SET_MODEL', model: 'keyed/chat-b' } }),
  ).toMatchObject({ status: 'rejected' });

  await auth.set('keyed', { type: 'api_key', key: 'sk-keyed-custom' });
  expect((await listModels(host, target)).map((m) => `${m.provider}/${m.id}`)).toEqual([
    'local/chat-a',
    'keyed/chat-b',
  ]);
});

test('intersects config modelCatalog with authenticated providers and honors fixed mode', async () => {
  const base = await project(
    `export default { model: 'openai/gpt-4.1', modelCatalog: { providers: ['openai'], disabled: ['openai/gpt-4o'] } };`,
  );
  const host = await openProject({
    ...base,
    env: { OPENAI_API_KEY: 'sk-open', ANTHROPIC_API_KEY: 'sk-ant' },
    kitActors: createFakeKitActors().actors,
  });
  const target = await startAgent(host);
  const items = await listModels(host, target);

  expect(items.every((m) => m.provider === 'openai')).toBe(true);
  expect(items.some((m) => m.id === 'gpt-4o')).toBe(false);
  expect(items.some((m) => m.id === 'gpt-4.1')).toBe(true);
  expect(
    await host.check?.({ ...target, event: { type: 'SET_MODEL', model: 'openai/gpt-4o' } }),
  ).toMatchObject({ status: 'rejected' });

  const fixedProject = await project(`export default { modelSelection: 'fixed' };`);
  const fixedHost = await openProject({
    ...fixedProject,
    env: { OPENAI_API_KEY: 'sk-open' },
    kitActors: createFakeKitActors().actors,
  });
  const fixedTarget = await startAgent(fixedHost);
  expect(await listModels(fixedHost, fixedTarget)).toEqual([]);
  expect(
    await fixedHost.send?.({
      ...fixedTarget,
      requestId: 'fixed-unauth',
      event: { type: 'SET_MODEL', model: 'anthropic/claude-sonnet-4-6' },
    }),
  ).toMatchObject({ status: 'rejected', persisted: false });
});

test('allows only the fixed model when authenticated in fixed mode', async () => {
  const base = await project(
    `export default { model: 'openai/gpt-4.1', modelSelection: 'fixed' };`,
  );
  const host = await openProject({
    ...base,
    env: { OPENAI_API_KEY: 'sk-open', ANTHROPIC_API_KEY: 'sk-ant' },
    kitActors: createFakeKitActors().actors,
  });
  const target = await startAgent(host);

  expect((await listModels(host, target)).map((m) => `${m.provider}/${m.id}`)).toEqual([
    'openai/gpt-4.1',
  ]);
  expect(await sendModel(host, target, 'fixed-same', 'openai/gpt-4.1')).toMatchObject({
    status: 'applied',
    persisted: true,
  });
  expect(await sendModel(host, target, 'fixed-other', 'openai/gpt-4o')).toMatchObject({
    status: 'rejected',
    persisted: false,
  });
});

const explicitLocalProject = async () => {
  const base = await project(`
import { ModelRegistry, RegistryModelCatalog } from '@zf/ai';
import { agentMachine } from '@zf/machines';
const catalog = new RegistryModelCatalog(new ModelRegistry({
  includeBuiltins: false,
  globalConfig: { providers: { local: { models: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] } } },
}));
const agent = agentMachine.configure({ model: 'local/a', catalog });
export default { machines: { agent }, modelCatalog: { disabled: ['local/b'] } };
`);
  await writeFile(
    join(base.cwd, '.zedflow', 'models.json'),
    JSON.stringify({
      providers: {
        local: {
          baseUrl: 'http://127.0.0.1:9001/v1',
          models: [
            { id: 'a', name: 'A' },
            { id: 'b', name: 'B' },
            { id: 'c', name: 'C' },
          ],
        },
      },
    }),
  );
  return base;
};

test('rejects unauthenticated explicit machine ModelCatalog entries even when registered on host, and intersects once authenticated', async () => {
  const base = await explicitLocalProject();
  const host = await openProject({ ...base, kitActors: createFakeKitActors().actors });
  const target = await startAgent(host);

  expect((await host.read(target)).data['model']).toBe('local/a');
  expect(await listModels(host, target)).toEqual([]);
  expect(await checkModel(host, target, 'local/a')).toMatchObject({ status: 'rejected' });
  expect(await sendModel(host, target, 'explicit-unauth', 'local/a')).toMatchObject({
    status: 'rejected',
    persisted: false,
  });

  const auth = new AuthFileStorage(join(base.cwd, '.zedflow', 'auth.json'));
  await auth.set('local', { type: 'api_key', key: 'sk-local-explicit' });

  expect(await listModels(host, target)).toEqual([{ provider: 'local', id: 'a', name: 'A' }]);
  expect(await sendModel(host, target, 'explicit-auth-ok', 'local/a')).toMatchObject({
    status: 'applied',
    persisted: true,
  });
  expect(await sendModel(host, target, 'explicit-host-disabled', 'local/b')).toMatchObject({
    status: 'rejected',
    persisted: false,
  });
  expect(await sendModel(host, target, 'explicit-outside-catalog', 'local/c')).toMatchObject({
    status: 'rejected',
    persisted: false,
  });
});

test('preserves custom client definitions overrides without host model guard interference', async () => {
  const customDef = {
    ...agentClientDefinition,
    contract: { ...agentClientDefinition.contract, queries: ['models'] },
    query: () => ({ items: [{ provider: 'custom', id: 'override', name: 'Override' }] }),
  };
  const customHost = await openProject({
    ...(await project()),
    definitions: { agent: customDef },
    kitActors: createFakeKitActors().actors,
  });
  const customTarget = await startAgent(customHost);
  expect(await listModels(customHost, customTarget)).toEqual([
    { provider: 'custom', id: 'override', name: 'Override' },
  ]);
  expect(
    await customHost.send?.({
      ...customTarget,
      requestId: 'custom-override-set',
      event: { type: 'SET_MODEL', model: 'openai/gpt-4o' },
    }),
  ).toMatchObject({ status: 'applied', persisted: true });
});
