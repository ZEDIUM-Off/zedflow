import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { CheckResult, ZedflowClient } from '@zf/client';
import { runTui, type TuiExtension } from '../src/index.ts';
import { createTerminal } from './support/fake-terminal.ts';
import { agentView, fakeClient, target } from './support/fake-client.ts';

const sessions: { abort: AbortController; done: Promise<void> }[] = [];
const flush = () => vi.advanceTimersByTimeAsync(40);
const session = (client: ZedflowClient, extensions: readonly TuiExtension[] = []) => {
  const terminal = createTerminal();
  const abort = new AbortController();
  const done = runTui(client, target, { terminal, signal: abort.signal, extensions });
  sessions.push({ abort, done });
  const submit = (text: string) => {
    terminal.state.input?.(text);
    terminal.state.input?.('\r');
  };
  return { terminal, abort, done, submit };
};

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  for (const { abort } of sessions) {
    abort.abort();
  }
  await Promise.allSettled(sessions.splice(0).map(({ done }) => done));
  vi.useRealTimers();
});

describe('runTui capability and cleanup boundaries', () => {
  it('orders a picker selection before a prompt while its advisory check is pending', async () => {
    const fake = fakeClient();
    let checked: ((result: CheckResult) => void) | undefined;
    const check = vi.fn(() => Promise.resolve<CheckResult>({ status: 'accepted' }));
    check.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          checked = resolve;
        }),
    );
    const app = session({ ...fake.client, check });
    await flush();
    app.submit('/model');
    await flush();
    app.terminal.state.input?.('\u001b[B');
    app.terminal.state.input?.('\r');
    app.submit('use the selected model');
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    expect(fake.state.sent).toEqual([]);
    checked?.({ status: 'accepted' });
    await flush();
    expect(fake.state.sent.map(({ event }) => event)).toEqual([
      { type: 'SET_MODEL', model: 'fake/two' },
      { type: 'PROMPT', text: 'use the selected model' },
    ]);
  });

  it('detaches immediately through /quit with a stalled send and queued work, never STOP', async () => {
    const fake = fakeClient();
    let checked: ((result: CheckResult) => void) | undefined;
    const check = vi.fn(
      () =>
        new Promise<CheckResult>((resolve) => {
          checked = resolve;
        }),
    );
    const app = session({ ...fake.client, check });
    await flush();
    app.submit('stalled');
    app.submit('/cancel');
    await flush();
    app.submit('/quit');
    await app.done;
    expect(fake.state.sent).toEqual([]);
    expect(app.terminal.state.stops).toBe(1);
    checked?.({ status: 'accepted' });
    await flush();
    expect(check).toHaveBeenCalledTimes(1);
    expect(fake.state.sent).toEqual([]);
  });

  it('preserves cancelled partial text when the next turn finishes', async () => {
    const fake = fakeClient();
    const app = session(fake.client);
    app.terminal.screen.rows = 40;
    await flush();
    fake.emit({ type: 'emitted', event: { type: 'model.delta', text: 'Cancelled partial' } });
    app.submit('/cancel');
    await flush();
    app.submit('another turn');
    await flush();
    fake.emit({ type: 'emitted', event: { type: 'model.delta', text: 'Next partial' } });
    fake.emit({
      type: 'snapshot',
      view: { ...agentView(), version: 2, data: { lastReply: 'Next final', turnCount: 1 } },
    });
    await flush();
    expect(app.terminal.screen.text()).toContain('Cancelled partial');
    expect(app.terminal.screen.text()).toContain('Next final');
    expect(app.terminal.screen.text()).not.toContain('Next partial');
  });

  it('separates pre-gap and post-recovery output without sending a workflow event', async () => {
    const fake = fakeClient({ ...agentView(), state: { turn: 'callingModel' } });
    const app = session(fake.client);
    await flush();
    fake.emit({ type: 'emitted', event: { type: 'model.delta', text: 'Before gap' } });
    fake.emit({ type: 'gap', dropped: 2 });
    await flush();
    fake.emit({ type: 'emitted', event: { type: 'model.delta', text: 'After gap' } });
    fake.emit({
      type: 'snapshot',
      view: { ...agentView(), version: 2, data: { lastReply: 'Recovered final', turnCount: 1 } },
    });
    await flush();
    expect(app.terminal.screen.text()).toContain('Before gap');
    expect(app.terminal.screen.text()).toContain('Recovered final');
    expect(app.terminal.screen.text()).not.toContain('After gap');
    expect(fake.state.sent).toEqual([]);
  });

  it('keeps observing after extension render and submit exceptions', async () => {
    const fake = fakeClient();
    const fail = (): never => {
      throw new Error('bad local renderer');
    };
    const app = session(fake.client, [
      {
        id: 'broken',
        create: () => ({ view: fail, event: fail, submit: fail }),
      },
    ]);
    await flush();
    expect(app.terminal.screen.text()).toContain('Extension broken: bad local renderer');
    fake.emit({ type: 'emitted', event: { type: 'tool.output', text: 'Healthy output' } });
    app.submit('bad submission');
    await flush();
    expect(app.terminal.screen.text()).toContain('Healthy output');
    expect(app.terminal.state.stops).toBe(0);
    expect(fake.listeners.size).toBe(1);
    expect(fake.state.sent).toEqual([]);
  });

  it('steers Enter submissions while the agent v1 snapshot is in turn', async () => {
    const fake = fakeClient({ ...agentView(), state: { turn: 'executingTools' } });
    const app = session(fake.client);
    await flush();
    app.submit('change direction');
    await flush();
    expect(fake.state.sent[0]?.event).toEqual({ type: 'STEER', text: 'change direction' });
  });

  it('rechecks capabilities after advisory validation before dispatch', async () => {
    const fake = fakeClient();
    let checked: ((result: CheckResult) => void) | undefined;
    const app = session({
      ...fake.client,
      check: () =>
        new Promise((resolve) => {
          checked = resolve;
        }),
    });
    await flush();
    app.submit('prompt');
    await flush();
    fake.emit({ type: 'snapshot', view: { ...agentView(), version: 2, interactive: false } });
    checked?.({ status: 'accepted' });
    await flush();
    expect(fake.state.sent).toEqual([]);
    expect(app.terminal.screen.text()).toContain('read only');
  });

  it('does not send a pending prompt after detach', async () => {
    const fake = fakeClient();
    let checked: ((result: CheckResult) => void) | undefined;
    const app = session({
      ...fake.client,
      check: () =>
        new Promise((resolve) => {
          checked = resolve;
        }),
    });
    await flush();
    app.submit('pending');
    await flush();
    app.abort.abort();
    await app.done;
    checked?.({ status: 'accepted' });
    await flush();
    expect(fake.state.sent).toEqual([]);
    expect(fake.state.disconnects).toBe(1);
    expect(app.terminal.state.stops).toBe(1);
  });

  it('surfaces advisory rejection without exiting the observer', async () => {
    const fake = fakeClient();
    const app = session({ ...fake.client, check: () => Promise.resolve({ status: 'unhandled' }) });
    await flush();
    app.submit('rejected');
    await flush();
    expect(fake.state.sent).toEqual([]);
    expect(app.terminal.screen.text()).toContain('Event check:');
    expect(app.terminal.state.stops).toBe(0);
    expect(fake.listeners.size).toBe(1);
  });

  it('allows sends when optional advisory check is absent', async () => {
    const fake = fakeClient();
    const { check: _check, ...client } = fake.client;
    const app = session(client);
    await flush();
    app.submit('allowed');
    await flush();
    expect(fake.state.sent[0]?.event).toEqual({ type: 'PROMPT', text: 'allowed' });
  });

  it('does not query or dispatch unavailable capabilities', async () => {
    const fake = fakeClient({
      ...agentView(),
      contract: { id: 'agent', version: 1, events: {}, queries: [] },
    });
    const query = vi.spyOn(fake.client, 'query');
    const { send: _send, ...client } = fake.client;
    const app = session(client);
    await flush();
    app.submit('/model');
    await flush();
    expect(app.terminal.screen.text()).toContain('not advertised');
    app.submit('/query history');
    await flush();
    app.submit('read only');
    await flush();
    expect(fake.state.sent).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects failed gap recovery, releases observation, and restores terminal ownership', async () => {
    const fake = fakeClient();
    let subscriptions = 0;
    const app = session({
      ...fake.client,
      subscribe: (run, receive) => {
        subscriptions += 1;
        if (subscriptions > 1) {
          return Promise.reject(new Error('offline'));
        }
        return fake.client.subscribe(run, receive);
      },
    });
    const result = app.done.catch((error: unknown) => error);
    await flush();
    fake.emit({ type: 'gap', dropped: 1 });
    await flush();
    expect(await result).toEqual(new Error('offline'));
    expect(fake.state.disconnects).toBe(1);
    expect(fake.listeners.size).toBe(0);
    expect(app.terminal.state.stops).toBe(1);
    expect(fake.state.sent).toEqual([]);
  });

  it('ignores stale snapshots without rolling the display back', async () => {
    const fake = fakeClient();
    const app = session(fake.client);
    await flush();
    fake.emit({ type: 'snapshot', view: { ...agentView(), version: 4, state: 'newest' } });
    fake.emit({ type: 'snapshot', view: { ...agentView(), version: 2, state: 'stale' } });
    await flush();
    app.submit('/state');
    await flush();
    expect(app.terminal.screen.text()).toContain('newest');
    expect(app.terminal.screen.text()).not.toContain('stale');
  });

  it('releases observation when terminal startup throws', async () => {
    const fake = fakeClient();
    const terminal = createTerminal();
    terminal.start = () => {
      throw new Error('terminal unavailable');
    };
    await expect(runTui(fake.client, target, { terminal })).rejects.toThrow('terminal unavailable');
    expect(fake.state.disconnects).toBe(1);
    expect(terminal.state.stops).toBe(1);
  });

  it('requires an initial snapshot and never starts a terminal without one', async () => {
    const fake = fakeClient();
    const terminal = createTerminal();
    const unsubscribe = vi.fn();
    await expect(
      runTui({ ...fake.client, subscribe: () => Promise.resolve(unsubscribe) }, target, {
        terminal,
      }),
    ).rejects.toThrow('Missing initial run snapshot');
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(terminal.state.starts).toBe(0);
  });
});

it('renders an early fragment that arrives before subscription acknowledgement', async () => {
  const fake = fakeClient();
  const app = session({
    ...fake.client,
    subscribe: async (target, receive) => {
      const stop = await fake.client.subscribe(target, receive);
      receive({ type: 'emitted', event: { type: 'model.delta', text: 'Early fragment' } });
      return stop;
    },
  });
  await flush();
  expect(app.terminal.screen.text()).toContain('Early fragment');
});

it('follows opaque model menu cursors without sending a page action as an event', async () => {
  const fake = fakeClient();
  const app = session({
    ...fake.client,
    query: async ({ cursor }) =>
      cursor === 'cursor'
        ? { items: [{ provider: 'a', id: 'second' }] }
        : { items: [{ provider: 'a', id: 'first' }], nextCursor: 'cursor' },
  });
  await flush();
  app.submit('/model');
  await flush();
  app.terminal.state.input?.('second');
  await flush();
  expect(fake.state.sent).toEqual([]);
  expect(app.terminal.screen.text()).toContain('a/second');
  app.terminal.state.input?.('\r');
  await flush();
  expect(fake.state.sent[0]?.event).toEqual({ type: 'SET_MODEL', model: 'a/second' });
});

it('Ctrl+C closes the model dialog and Ctrl+D then detaches', async () => {
  const fake = fakeClient();
  const app = session(fake.client);
  await flush();
  app.submit('/model');
  await flush();
  expect(app.terminal.screen.text()).toContain('fake/two');
  app.terminal.state.input?.('\u0003');
  await flush();
  expect(app.terminal.screen.text()).not.toContain('fake/two');
  app.terminal.state.input?.('\u0004');
  await app.done;
  expect(app.terminal.state.stops).toBe(1);
  expect(fake.state.sent).toEqual([]);
});
