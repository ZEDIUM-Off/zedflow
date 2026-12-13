import { createFakeKitActors } from '@zf/kit';
import { runTui } from '@zf/tui';
import { expect, onTestFinished, test } from 'vite-plus/test';
import { openProject } from '../../src/index.ts';
import { createTerminal } from '../../../tui/tests/support/fake-terminal.ts';
import { project } from './fixtures.ts';

const startTui = async (
  env: Record<string, string>,
  config?: string,
): Promise<{
  readonly host: Awaited<ReturnType<typeof openProject>>;
  readonly target: { readonly projectId: string; readonly runId: string };
  readonly press: (...keys: string[]) => void;
  readonly screen: () => string;
}> => {
  const base = await project(config);
  const host = await openProject({ ...base, env, kitActors: createFakeKitActors().actors });
  const started = await host.start?.({
    projectId: 'project',
    machineId: 'agent',
    requestId: 'tui-start',
  });
  if (!started) {
    throw new Error('Expected run launch');
  }
  const target = { projectId: started.projectId, runId: started.runId };
  await expect.poll(async () => (await host.read(target)).status).toBe('waiting');
  const terminal = createTerminal();
  terminal.screen.columns = 100;
  terminal.screen.rows = 36;
  const abort = new AbortController();
  const done = runTui(host, target, { terminal, signal: abort.signal });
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
  return { host, target, press, screen: () => terminal.screen.text() };
};

test('TUI opens authenticated-only model picker, cycles from unauthenticated default, and rejects unauth /model', async () => {
  const { host, target, press, screen } = await startTui(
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
  await expect.poll(async () => (await host.read(target)).data['model']).toBe('openai/gpt-4.1');

  press('\u0010');
  await expect.poll(async () => (await host.read(target)).data['model']).toBe('openai/gpt-4o');

  press('/model anthropic/claude-haiku-4-5', '\r');
  await expect.poll(screen).toContain('rejected');
  expect((await host.read(target)).data['model']).toBe('openai/gpt-4o');
});

test('TUI remains responsive and shows no available models when host has zero credentials', async () => {
  const { press, screen } = await startTui({});
  press('\u000c');
  await expect.poll(screen).toContain('No available models');
  press('\u0010');
  await expect.poll(screen).toContain('No available models');
});
