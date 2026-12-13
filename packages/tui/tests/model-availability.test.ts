import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RunView } from '@zf/client';
import { runTui } from '../src/index.ts';
import { createTerminal } from './support/fake-terminal.ts';
import { agentView, fakeClient, target } from './support/fake-client.ts';

const flush = () => vi.advanceTimersByTimeAsync(50);
const sessions: { abort: AbortController; done: Promise<void> }[] = [];

const open = (
  view: RunView,
  models: readonly { provider: string; id: string; name?: string }[],
) => {
  const fake = fakeClient(view);
  vi.spyOn(fake.client, 'query').mockImplementation(() => Promise.resolve({ items: [...models] }));
  const terminal = createTerminal();
  terminal.screen.columns = 96;
  terminal.screen.rows = 38;
  const abort = new AbortController();
  const done = runTui(fake.client, target, { terminal, signal: abort.signal });
  sessions.push({ abort, done });
  const press = (...keys: string[]) => {
    for (const key of keys) {
      terminal.state.input?.(key);
    }
  };
  const events = () => fake.state.sent.map((s) => s.event);
  const screen = () => terminal.screen.text();
  return { ...fake, press, events, screen };
};

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  for (const { abort } of sessions) {
    abort.abort();
  }
  await Promise.all(sessions.splice(0).map(({ done }) => done));
  vi.useRealTimers();
});

test('reports no available models for empty catalogs across picker and cycle shortcuts', async () => {
  const app = open(agentView(), []);
  await flush();
  app.press('/model', '\r');
  await flush();
  expect(app.screen()).toContain('No available models');

  app.press('\u0010');
  await flush();
  expect(app.events()).toEqual([]);
  expect(app.screen()).toContain('No available models');

  app.press('\u001b[80;6u');
  await flush();
  expect(app.events()).toEqual([]);

  app.press('still usable', '\r');
  await flush();
  expect(app.events()).toEqual([{ type: 'PROMPT', text: 'still usable' }]);
});

test('cycles forward and backward from an unauthenticated current model like Pi', async () => {
  const initial = {
    ...agentView(),
    data: { ...agentView().data, model: 'anthropic/unauthenticated' },
  };
  const app = open(initial, [
    { provider: 'openai', id: 'gpt-4o', name: 'GPT-4o' },
    { provider: 'openai', id: 'gpt-4.1', name: 'GPT-4.1' },
  ]);
  await flush();

  app.press('\u0010');
  await flush();
  expect(app.events()).toEqual([{ type: 'SET_MODEL', model: 'openai/gpt-4o' }]);

  app.press('\u001b[80;6u');
  await flush();
  expect(app.events()).toEqual([
    { type: 'SET_MODEL', model: 'openai/gpt-4o' },
    { type: 'SET_MODEL', model: 'openai/gpt-4.1' },
  ]);
});

test('switches to a single available model when current is absent, then reports no other models', async () => {
  const initial = {
    ...agentView(),
    data: { ...agentView().data, model: 'anthropic/unauthenticated' },
  };
  const app = open(initial, [{ provider: 'openai', id: 'gpt-4o', name: 'GPT-4o' }]);
  await flush();

  app.press('\u0010');
  await flush();
  expect(app.events()).toEqual([{ type: 'SET_MODEL', model: 'openai/gpt-4o' }]);

  app.emit({
    type: 'snapshot',
    view: { ...initial, version: 2, data: { ...initial.data, model: 'openai/gpt-4o' } },
  });
  await flush();
  app.press('\u0010');
  await flush();
  expect(app.events()).toEqual([{ type: 'SET_MODEL', model: 'openai/gpt-4o' }]);
  expect(app.screen()).toContain('No other available models');
});

test('surfaces direct /model rejection without mutating state', async () => {
  const app = open(agentView(), [{ provider: 'openai', id: 'gpt-4o', name: 'GPT-4o' }]);
  vi.spyOn(app.client, 'check').mockResolvedValueOnce({
    status: 'rejected',
    rejections: [{ source: 'machine', reasons: [{ type: 'rejected' }] }],
  });
  await flush();
  app.press('/model anthropic/claude-haiku-4-5', '\r');
  await flush();
  expect(app.events()).toEqual([]);
  expect(app.screen()).toContain('rejected');
});
