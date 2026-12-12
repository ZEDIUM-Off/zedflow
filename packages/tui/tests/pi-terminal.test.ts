import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RunView } from '@zf/client';
import { runTui, type TuiExtension, type PanelControls } from '../src/index.ts';
import { createTerminal } from './support/fake-terminal.ts';
import { agentView, fakeClient, target } from './support/fake-client.ts';

const flush = () => vi.advanceTimersByTimeAsync(50);
const busy = () => ({ ...agentView(), state: { turn: 'callingModel' } });
const sessions: { abort: AbortController; done: Promise<void> }[] = [];
const open = (view: RunView = agentView(), extensions: TuiExtension[] = []) => {
  const fake = fakeClient(view);
  const terminal = createTerminal();
  terminal.screen.columns = 96;
  terminal.screen.rows = 38;
  const abort = new AbortController();
  const done = runTui(fake.client, target, {
    terminal,
    extensions,
    signal: abort.signal,
    location: '~/work (main)',
  });
  sessions.push({ abort, done });
  const press = (...keys: string[]) => {
    for (const key of keys) {
      terminal.state.input?.(key);
    }
  };
  const events = () => fake.state.sent.map((s) => s.event);
  const screen = () => terminal.screen.text();
  const snapshot = (version: number, state: unknown, turnCount: number) =>
    fake.emit({
      type: 'snapshot',
      view: { ...view, version, state, data: { ...view.data, turnCount } },
    });
  return { ...fake, terminal, press, events, screen, snapshot, abort, done };
};

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  for (const { abort } of sessions) {
    abort.abort();
  }
  await Promise.all(sessions.splice(0).map(({ done }) => done));
  vi.useRealTimers();
});

test('keeps XState activity and delivery acknowledgements out of chat, with a reversible inspector', async () => {
  const app = open();
  await flush();
  app.press('Welcome', '\r');
  app.emit({ type: 'activity', event: { type: 'START', actorId: 'tech' } });
  app.emit({ type: 'activity', event: { type: 'transition' } });
  await flush();
  expect(app.screen()).toContain('Welcome');
  expect(app.screen()).toContain('~/work (main)');
  expect(app.screen()).not.toMatch(/transition|tech|State:|Sent PROMPT|You:|Usage:|persisted/u);
  app.press('/inspect', '\r');
  app.emit({ type: 'activity', event: { type: 'START', actorId: 'tech' } });
  await flush();
  expect(app.screen()).toContain('tech');
  expect(app.screen()).toContain('State:');
  app.press('/inspect', '\r');
  await flush();
  expect(app.screen()).not.toMatch(/tech|State:/u);
  expect(app.events()).toEqual([{ type: 'PROMPT', text: 'Welcome' }]);
});

test('renders slash completion, inline searchable thinking and model menus, then restores the draft', async () => {
  const app = open();
  await flush();
  app.press('/');
  await flush();
  expect(app.screen()).toContain('Select model');
  app.press('thinking');
  await flush();
  app.press('\r');
  await flush();
  expect(app.screen()).toContain('Thinking Level');
  expect(app.screen()).not.toContain('set as default');
  app.press('high', '\r');
  await flush();
  app.press('my draft', '\u000c');
  await flush();
  expect(app.screen()).toContain('fake/two');
  app.press('two', '\r', '\r');
  await flush();
  expect(app.events()).toEqual([
    { type: 'SET_THINKING', thinking: 'high' },
    { type: 'SET_MODEL', model: 'fake/two' },
    { type: 'PROMPT', text: 'my draft' },
  ]);
});

test('Escape closes autocomplete without cancelling, then interrupts active work', async () => {
  const app = open(busy());
  await flush();
  app.press('/');
  await flush();
  app.press('\u001b');
  await flush();
  expect(app.events()).toEqual([]);
  app.press('\u001b');
  await flush();
  expect(app.events()).toEqual([{ type: 'CANCEL' }]);
});

test('cycles thinking and models with Pi shortcuts, without submitting editor content', async () => {
  const app = open();
  await flush();
  app.press('draft', '\u001b[Z');
  await flush();
  app.press('\u0010');
  await flush();
  expect(app.screen()).toContain('draft');
  expect(app.events()).toEqual([
    { type: 'SET_THINKING', thinking: 'minimal' },
    { type: 'SET_MODEL', model: 'fake/two' },
  ]);
});

test('queues local follow-ups only after completed turns and ignores repeated idle snapshots', async () => {
  const app = open(busy());
  await flush();
  app.press('first', '\u001b\r', 'second', '\u001b\r');
  await flush();
  expect(app.screen()).toContain('Follow-up (2)');
  expect(app.events()).toEqual([]);
  app.snapshot(2, 'idle', 1);
  app.snapshot(3, 'idle', 1);
  await flush();
  expect(app.events()).toEqual([{ type: 'PROMPT', text: 'first' }]);
  app.snapshot(4, busy().state, 1);
  app.snapshot(5, 'idle', 2);
  await flush();
  expect(app.events()).toEqual([
    { type: 'PROMPT', text: 'first' },
    { type: 'PROMPT', text: 'second' },
  ]);
});

test('restores a queued follow-up for editing and never drains paused messages on recovery', async () => {
  const app = open(busy());
  await flush();
  app.press('follow-up', '\u001b\r');
  app.emit({ type: 'gap', dropped: 2 });
  await flush();
  app.snapshot(3, 'idle', 1);
  await flush();
  expect(app.screen()).toContain('Paused');
  expect(app.events()).toEqual([]);
  app.press('\u001b[1;3A', '!', '\r');
  await flush();
  expect(app.events()).toEqual([{ type: 'PROMPT', text: 'follow-up!' }]);
});

test('discards queued dispatch after a gap even if the new connection is writable', async () => {
  const app = open();
  let release: (() => void) | undefined;
  vi.spyOn(app.client, 'check').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ status: 'accepted' });
      }),
  );
  await flush();
  app.press('pre-gap', '\r');
  await flush();
  app.emit({ type: 'gap', dropped: 2 });
  await flush();
  release?.();
  await flush();
  expect(app.events()).toEqual([]);
  expect(app.screen()).toContain('Connection changed');
});

test('collapses CodeCall phases in place and reveals details with Ctrl+O', async () => {
  const app = open(busy());
  await flush();
  for (const phase of ['checking', 'running']) {
    app.emit({
      type: 'emitted',
      event: { type: 'code.progress', entry: 'scripts/001-calc.ts', phase },
    });
  }
  app.emit({
    type: 'snapshot',
    view: {
      ...agentView(),
      version: 2,
      data: { ...agentView().data, lastExecution: { ordinal: 1, ok: true, durationMs: 8 } },
    },
  });
  await flush();
  expect(app.screen()).toContain('CodeCall scripts/001-calc.ts · completed · 8 ms');
  expect(app.screen()).not.toContain('checking');
  app.press('\u000f');
  await flush();
  expect(app.screen()).toContain('checking → running → completed');
  expect(app.screen().match(/001-calc/gu)).toHaveLength(1);
});

test('an installed panel owns keys until Escape, uses normal grants, and disposes once', async () => {
  const dispose = vi.fn();
  let controls: PanelControls | undefined;
  const extension: TuiExtension = {
    id: 'details',
    match: { machineId: 'assistant' },
    create: () => ({
      panel: (api) => {
        controls = api;
        return {
          render: () => [`Panel ${api.view().version}\u001b]52;c;x\u0007`],
          invalidate: () => {},
          dispose,
          handleInput: () => {
            void api.send({ type: 'SET_THINKING', thinking: 'low' });
          },
        };
      },
    }),
  };
  const app = open(agentView(), [extension]);
  await flush();
  app.press('/panel details', '\r');
  await flush();
  expect(app.screen()).toContain('Panel 1');
  expect(app.terminal.output.join('')).not.toContain('\u001b]52;');
  app.press('x');
  await flush();
  await expect(controls?.send({ type: 'STOP' })).rejects.toThrow('not advertised');
  app.press('\u001b');
  await flush();
  await expect(controls?.send({ type: 'RESET' })).rejects.toThrow('Inactive panel');
  expect(app.events()).toEqual([{ type: 'SET_THINKING', thinking: 'low' }]);
  app.abort.abort();
  await app.done;
  expect(dispose).toHaveBeenCalledOnce();
});

test('notifies once per failed turn and permits a follow-up on the next successful turn', async () => {
  const app = open();
  await flush();
  for (const version of [2, 5]) {
    app.snapshot(version, busy().state, 0);
    for (const offset of [1, 2]) {
      app.emit({
        type: 'snapshot',
        view: {
          ...agentView(),
          version: version + offset,
          data: { ...agentView().data, turnFailed: true },
        },
      });
    }
  }
  app.snapshot(8, busy().state, 0);
  app.press('try again', '\u001b\r');
  app.snapshot(9, 'idle', 1);
  await flush();
  expect(app.screen().match(/Turn failed/gu)).toHaveLength(2);
  expect(app.events()).toEqual([{ type: 'PROMPT', text: 'try again' }]);
});

test('keeps unsent local input paused across an explicit reset', async () => {
  const app = open(busy());
  await flush();
  app.press('keep me', '\u001b\r');
  app.snapshot(2, 'idle', 0);
  app.press('/reset confirm', '\r');
  await flush();
  expect(app.screen()).toContain('Paused');
  app.press('\u001b[1;3A', '\r');
  await flush();
  expect(app.events()).toEqual([{ type: 'RESET' }, { type: 'PROMPT', text: 'keep me' }]);
});

test('collapses a bracketed paste in the Pi editor and expands it only on submit', async () => {
  const app = open();
  await flush();
  const lines = Array.from({ length: 12 }, (_, i) => `paragraph ${i}`);
  app.press(`\u001b[200~${lines.join('\r')}\u001b[201~`);
  await flush();
  expect(app.screen()).toContain('[paste #1 +12 lines]');
  expect(app.events()).toEqual([]);
  app.press('\r');
  await flush();
  expect(app.events()).toEqual([{ type: 'PROMPT', text: lines.join('\n') }]);
});

test('drops a model cycle from a previous connection even when its model is unchanged', async () => {
  const app = open();
  let release: (() => void) | undefined;
  vi.spyOn(app.client, 'query').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ items: [{ provider: 'fake', id: 'two' }] });
      }),
  );
  await flush();
  app.press('\u0010');
  await flush();
  app.emit({ type: 'gap', dropped: 1 });
  await flush();
  release?.();
  await flush();
  expect(app.events()).toEqual([]);
});

test('ignores a stale reset acknowledgement after reconnecting to a new snapshot', async () => {
  const app = open();
  let release: (() => void) | undefined;
  vi.spyOn(app.client, 'send').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ status: 'applied', persisted: true });
      }),
  );
  await flush();
  app.press('/reset confirm', '\r');
  await flush();
  app.emit({ type: 'gap', dropped: 1 });
  await flush();
  app.emit({
    type: 'snapshot',
    view: {
      ...agentView(),
      version: 2,
      data: { ...agentView().data, lastReply: 'New response', turnCount: 1 },
    },
  });
  await flush();
  release?.();
  await flush();
  expect(app.screen()).toContain('New response');
  expect(app.screen()).not.toContain('Conversation cleared');
});

test('a panel closed during an async check can no longer dispatch its pending command', async () => {
  let controls: PanelControls | undefined;
  const app = open(agentView(), [
    {
      id: 'custom',
      create: () => ({
        panel: (api) => {
          controls = api;
          return { render: () => ['Details'], invalidate: () => {} };
        },
      }),
    },
  ]);
  let release: (() => void) | undefined;
  vi.spyOn(app.client, 'check').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ status: 'accepted' });
      }),
  );
  await flush();
  app.press('/panel custom', '\r');
  await flush();
  const pending = controls?.send({ type: 'RESET' });
  await flush();
  app.press('\u001b');
  release?.();
  await expect(pending).rejects.toThrow('Inactive panel');
  expect(app.events()).toEqual([]);
});

test('interrupt restores the local queue ahead of the draft without adding a synthetic command to history', async () => {
  const app = open(busy());
  await flush();
  app.press('steering', '\r', 'next', '\u001b\r', 'draft', '\u001b');
  await flush();
  expect(app.events()).toEqual([{ type: 'STEER', text: 'steering' }, { type: 'CANCEL' }]);
  expect(app.screen()).not.toContain('Paused');
  app.snapshot(2, 'idle', 0);
  app.press('\r', '\u001b[A', '\u001b[A', '\u001b[A');
  await flush();
  expect(app.events().at(-1)).toEqual({ type: 'PROMPT', text: 'next\n\ndraft' });
  expect(app.screen()).not.toContain('/cancel');
});
