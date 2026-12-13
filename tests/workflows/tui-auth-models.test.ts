import { openProject } from '@zf/cli';
import { createFakeKitActors } from '@zf/kit';
import { runTui } from '@zf/tui';
import { expect, onTestFinished, test } from 'vite-plus/test';
import { peer, project } from '../../packages/cli/tests/clients/fixtures.ts';
import { createTerminal } from '../../packages/tui/tests/support/fake-terminal.ts';

const startTui = async (
  env: Record<string, string>,
  config?: string,
): Promise<{
  readonly client: Awaited<ReturnType<typeof peer>>;
  readonly target: { readonly projectId: string; readonly runId: string };
  readonly press: (...keys: string[]) => void;
  readonly screen: () => string;
}> => {
  const base = await project(config);
  const host = await openProject({ ...base, env, kitActors: createFakeKitActors().actors });
  const client = await peer(host);
  const started = await client.start?.({
    projectId: 'project',
    machineId: 'agent',
    requestId: 'tui-start',
  });
  if (!started) {
    throw new Error('Expected run launch');
  }
  const target = { projectId: started.projectId, runId: started.runId };
  await expect.poll(async () => (await client.read(target)).status).toBe('waiting');
  const terminal = createTerminal();
  terminal.screen.columns = 100;
  terminal.screen.rows = 36;
  const abort = new AbortController();
  const done = runTui(client, target, { terminal, signal: abort.signal });
  onTestFinished(async () => {
    abort.abort();
    await done;
  });
  const press = (...keys: string[]) => {
    for (const key of keys) {
      terminal.state.input?.(key);
    }
  };
  await expect.poll(() => terminal.screen.text()).toContain('anthropic/claude-sonnet-4-6');
  return { client, target, press, screen: () => terminal.screen.text() };
};

test('TUI over ZCP opens authenticated-only picker, cycles from unauthenticated default, and checks manual /model', async () => {
  const { client, target, press, screen } = await startTui(
    { OPENAI_API_KEY: 'sk-tui-only-openai' },
    `export default { modelCatalog: { models: ['anthropic/claude-sonnet-4-6', 'openai/gpt-4o', 'openai/gpt-4.1'] } };`,
  );

  press('\u000c');
  await expect.poll(screen).toContain('2 available models');
  expect(screen()).toContain('openai/gpt-4o');
  expect(screen()).toContain('openai/gpt-4.1');
  expect(screen()).not.toContain('anthropic/claude-haiku-4-5');
  press('\u001b');

  press('\u0010');
  await expect.poll(async () => (await client.read(target)).data['model']).toBe('openai/gpt-4.1');

  press('\u0010');
  await expect.poll(async () => (await client.read(target)).data['model']).toBe('openai/gpt-4o');

  press('/model anthropic/claude-sonnet-4-6', '\r');
  await expect.poll(screen).toContain('rejected');
  expect((await client.read(target)).data['model']).toBe('openai/gpt-4o');

  press('/model openai/gpt-4.1', '\r');
  await expect.poll(async () => (await client.read(target)).data['model']).toBe('openai/gpt-4.1');
});

test('TUI over ZCP remains responsive and shows no available models when host has zero credentials', async () => {
  const { press, screen } = await startTui({});
  press('\u000c');
  await expect.poll(screen).toContain('No available models');
  press('\u0010');
  await expect.poll(screen).toContain('No available models');
});
