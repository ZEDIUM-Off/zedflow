import { join } from 'node:path';
import { AuthFileStorage } from '@zf/ai';
import type { ZedflowClient } from '@zf/client';
import { createFakeKitActors } from '@zf/kit';
import { expect, test } from 'vite-plus/test';
import { openProject } from '../../src/index.ts';
import { project } from './fixtures.ts';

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
    requestId: 'start-chatgpt-oauth',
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

test('exposes built-in openai/gpt-6.3-astra immediately after global openai OAuth login without overlays', async () => {
  const base = await project();
  const host = await openProject({ ...base, kitActors: createFakeKitActors().actors });
  const target = await startAgent(host);

  expect(await listModels(host, target)).toEqual([]);
  expect(
    await host.check?.({ ...target, event: { type: 'SET_MODEL', model: 'openai/gpt-6.3-astra' } }),
  ).toMatchObject({ status: 'rejected' });

  const globalAuth = new AuthFileStorage(join(base.globalDir, 'auth.json'));
  await globalAuth.set('openai', {
    type: 'oauth',
    access: 'chatgpt-fake-access-token',
    refresh: 'chatgpt-fake-refresh-token',
    expires: 9_999_999_999,
  });

  const models = await listModels(host, target);
  expect(models).toContainEqual({
    provider: 'openai',
    id: 'gpt-6.3-astra',
    name: 'GPT-6.3 Astra',
  });
  expect(models.every((item) => item.provider === 'openai')).toBe(true);
  expect(models.some((item) => item.id.includes('moderation'))).toBe(false);
  expect(JSON.stringify(models)).not.toContain('chatgpt-fake-access-token');

  expect(
    await host.send?.({
      ...target,
      requestId: 'select-astra',
      event: { type: 'SET_MODEL', model: 'openai/gpt-6.3-astra' },
    }),
  ).toMatchObject({ status: 'applied', persisted: true });
  expect((await host.read(target)).data['model']).toBe('openai/gpt-6.3-astra');
});
