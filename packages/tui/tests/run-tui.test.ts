import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { RunView, ZedflowClient } from '@zf/client';
import { runTui, agentExtension, type TuiExtension } from '../src/index.ts';
import { createTerminal } from './support/fake-terminal.ts';
import { agentView, fakeClient, target } from './support/fake-client.ts';

const sessions: { abort: AbortController; done: Promise<void> }[] = [];
const flush = () => vi.advanceTimersByTimeAsync(40);
const launch = (view = agentView(), extensions: readonly TuiExtension[] = []) => {
  const fake = fakeClient(view);
  const terminal = createTerminal();
  const abort = new AbortController();
  const done = runTui(fake.client, target, { terminal, signal: abort.signal, extensions });
  sessions.push({ abort, done });
  const input = (data: string) => terminal.state.input?.(data);
  const submit = (text: string) => {
    input(text);
    input('\r');
  };
  return { ...fake, terminal, abort, done, input, submit };
};

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  for (const { abort } of sessions) {
    abort.abort();
  }
  await Promise.allSettled(sessions.splice(0).map(({ done }) => done));
  vi.useRealTimers();
});

describe('runTui public terminal application', () => {
  it('lives until detach, edits multiline prompts, recalls history, and never stops a run', async () => {
    const app = launch();
    let exited = false;
    void app.done.then(() => {
      exited = true;
    });
    await flush();
    expect(app.terminal.screen.text()).toContain('fake/one');
    app.input('first');
    app.input('\n');
    app.input('second');
    app.input('\r');
    await flush();
    expect(app.state.sent[0]?.event).toEqual({ type: 'PROMPT', text: 'first\nsecond' });
    expect(app.state.sent[0]?.requestId).toBeTruthy();
    app.input('\u001b[A');
    app.input('\r');
    await flush();
    expect(app.state.sent[1]?.event).toEqual(app.state.sent[0]?.event);
    expect(exited).toBe(false);
    app.input('\u0003');
    expect(app.terminal.state.stops).toBe(0);
    app.input('\u0003');
    await app.done;
    expect(app.state.sent.some(({ event }) => event.type === 'STOP')).toBe(false);
    expect(app.state.disconnects).toBe(1);
    expect(app.listeners.size).toBe(0);
    expect(app.terminal.state).toMatchObject({ starts: 1, stops: 1 });
    expect(app.terminal.state.input).toBeUndefined();
    expect(app.terminal.output.join('')).toContain('\u001b[?1049l');
  });

  it('supports steering, explicit reset, cancel, model selection, and named bounded reads', async () => {
    const app = launch();
    const queried = vi.spyOn(app.client, 'query');
    await flush();
    app.submit('/steer change direction');
    await flush();
    app.emit({
      type: 'snapshot',
      view: { ...agentView(), version: 2, state: { turn: 'callingModel' } },
    });
    app.input('\u001b');
    app.emit({ type: 'snapshot', view: { ...agentView(), version: 3 } });
    await flush();
    app.submit('/reset');
    await flush();
    expect(app.terminal.screen.text()).toContain('/reset confirm');
    app.submit('/reset confirm');
    await flush();
    app.submit('/thinking high');
    await flush();
    app.submit('/model');
    await flush();
    expect(app.terminal.screen.text()).toContain('fake/two');
    app.input('\u001b[B');
    app.input('\r');
    await flush();
    app.submit('/query history');
    await flush();
    expect(app.state.sent.map(({ event }) => event)).toEqual([
      { type: 'STEER', text: 'change direction' },
      { type: 'CANCEL' },
      { type: 'RESET' },
      { type: 'SET_THINKING', thinking: 'high' },
      { type: 'SET_MODEL', model: 'fake/two' },
    ]);
    expect(queried).toHaveBeenLastCalledWith({ ...target, name: 'history', limit: 100 });
    app.submit('/quit');
    await app.done;
  });

  it('streams Markdown, progress and tool output, then reconciles the authoritative reply', async () => {
    const app = launch();
    await flush();
    app.emit({ type: 'emitted', event: { type: 'model.delta', text: '**Hello' } });
    app.emit({ type: 'emitted', event: { type: 'model.delta', text: ' world**' } });
    app.emit({
      type: 'activity',
      event: { type: 'code.progress', phase: 'running', entry: 'task' },
    });
    app.emit({ type: 'emitted', event: { type: 'tool.output', text: 'tool result' } });
    await flush();
    expect(app.terminal.screen.text()).toContain('Hello world');
    expect(app.terminal.screen.text()).toContain('tool result');
    app.emit({
      type: 'snapshot',
      view: {
        ...app.state.view,
        version: 2,
        data: { ...app.state.view.data, lastReply: 'Final answer', turnCount: 1 },
      },
    });
    await flush();
    expect(app.terminal.screen.text()).toContain('Final answer');
    expect(app.terminal.screen.text()).not.toContain('Hello world');
    expect(app.terminal.output.join('')).toContain('CodeCall');
    expect(agentExtension.match?.contract).toEqual({ id: 'agent', version: 1 });
  });

  it('provides a scrollable follow-end viewport, resizing, and bounded local history', async () => {
    const app = launch();
    await flush();
    for (let index = 0; index < 250; index += 1) {
      app.emit({ type: 'emitted', event: { type: 'tool.output', text: `entry-${index}` } });
    }
    await flush();
    expect(app.terminal.screen.text()).toContain('entry-249');
    app.input('\u001b[5~');
    await flush();
    expect(app.terminal.screen.text()).not.toContain('entry-249');
    app.input('\u001b[1;5H');
    await flush();
    expect(app.terminal.screen.text()).not.toContain('entry-0\n');
    app.terminal.screen.columns = 34;
    app.terminal.screen.rows = 12;
    app.terminal.state.resize?.();
    await flush();
    expect(app.terminal.screen.text().split('\n')).toHaveLength(12);
    app.input('\u001b[1;5F');
    await flush();
    expect(app.terminal.screen.text()).toContain('entry-249');
    expect(app.terminal.screen.text()).not.toContain('State:');
    app.submit('/inspect');
    await flush();
    expect(app.terminal.screen.text()).toContain('State:');
  });

  it('accepts generic JSON only for advertised writable capabilities', async () => {
    const view: RunView = {
      ...agentView(),
      machineId: 'counter',
      data: { count: 0 },
      events: ['ADD'],
      contract: { id: 'counter', version: 1, events: { ADD: { amount: 'number' } }, queries: [] },
    };
    const app = launch(view);
    await flush();
    app.submit('{"type":"ADD","amount":2}');
    await flush();
    app.submit('/event {"type":"STOP"}');
    await flush();
    expect(app.terminal.screen.text()).toContain('Event not advertised');
    app.submit('[]');
    await flush();
    expect(app.terminal.screen.text()).toContain('JSON object');
    expect(app.state.sent.map(({ event }) => event)).toEqual([{ type: 'ADD', amount: 2 }]);
    app.emit({ type: 'snapshot', view: { ...view, version: 2, interactive: false } });
    app.submit('{"type":"ADD","amount":3}');
    await flush();
    expect(app.state.sent).toHaveLength(1);
  });

  it('treats a run without a contract as read only despite misleading event names', async () => {
    const { contract: _contract, ...view } = agentView();
    const app = launch(view);
    await flush();
    app.submit('/event {"type":"PROMPT","text":"no"}');
    await flush();
    expect(app.state.sent).toHaveLength(0);
    expect(app.terminal.screen.text()).toContain('read only');
  });

  it('matches trusted machine, contract, state, actor and tool extensions without remote code loading', async () => {
    const rendered = vi.fn(() => [{ text: 'Custom tool panel' }]);
    const extension: TuiExtension = {
      id: 'local',
      match: {
        machineId: 'assistant',
        contract: { id: 'agent', version: 1 },
        actor: 'active',
        state: (state) => state === 'idle',
        tool: 'search',
      },
      create: () => ({ event: rendered }),
    };
    const app = launch({ ...agentView(), data: { extension: '/untrusted/module.ts' } }, [
      extension,
    ]);
    await flush();
    app.emit({ type: 'emitted', event: { type: 'tool.output', tool: 'other', text: 'ignored' } });
    app.emit({ type: 'emitted', event: { type: 'tool.output', tool: 'search', text: 'result' } });
    await flush();
    expect(rendered).toHaveBeenCalledTimes(1);
    expect(app.terminal.screen.text()).toContain('Custom tool panel');
  });

  it('accepts the exported agent extension and local typed command/render overrides', async () => {
    const extension: TuiExtension = {
      id: 'commands',
      match: { machineId: 'assistant' },
      create: () => ({
        view: () => [{ key: 'custom', text: 'Local extension view' }],
        submit: (text) => ({ type: 'STEER', text }),
      }),
    };
    const app = launch(agentView(), [extension, agentExtension]);
    await flush();
    expect(app.terminal.screen.text()).toContain('Local extension view');
    app.submit('custom prompt');
    await flush();
    expect(app.state.sent[0]?.event).toEqual({ type: 'STEER', text: 'custom prompt' });
    app.input('/steer first');
    app.input('\n');
    app.input('second');
    app.input('\r');
    await flush();
    expect(app.state.sent[1]?.event).toEqual({ type: 'STEER', text: 'first\nsecond' });
  });

  it('marks gaps, resubscribes for a full snapshot, and cleans every observer on abort', async () => {
    const app = launch();
    await flush();
    app.state.view = { ...app.state.view, version: 5, state: 'recovered' };
    app.emit({ type: 'gap', dropped: 3 });
    await flush();
    expect(app.state.subscriptions).toBe(2);
    expect(app.state.disconnects).toBe(1);
    app.submit('/state');
    await flush();
    expect(app.terminal.screen.text()).toContain('recovered');
    expect(app.terminal.screen.text().replaceAll('\n', ' ')).toContain('cannot be reconstructed');
    app.abort.abort();
    await app.done;
    expect(app.state.disconnects).toBe(2);
    expect(app.listeners.size).toBe(0);
    expect(app.state.sent).toEqual([]);
  });

  it('neutralizes controls in snapshots, Markdown entities, tools, errors and bracketed paste', async () => {
    const attack = '\u001b]52;c;c2VjcmV0\u0007\u009b2J\u202e';
    const app = launch({ ...agentView(), machineId: `machine${attack}` });
    await flush();
    app.emit({
      type: 'emitted',
      event: {
        type: 'model.delta',
        text: `# safe\n${attack} &#27;]52;c;secret&#7; [link](javascript:alert)`,
      },
    });
    app.emit({ type: 'emitted', event: { type: 'tool.output', text: attack } });
    app.input(`\u001b[200~hello${attack}`);
    app.input('\u001b[201~');
    await flush();
    app.input('\r');
    await flush();
    const output = app.terminal.output.join('');
    expect(output).not.toContain('\u001b]52;');
    expect(output).not.toContain('\u009b');
    expect(output).not.toContain('\u202e');
    expect(output.replaceAll('\u001b]8;;\u0007', '')).not.toContain('\u001b]8;');
    expect(app.state.sent[0]?.event['text']).not.toContain('\u001b');
    expect(app.state.sent).toHaveLength(1);
  });

  it('enables SGR mouse tracking, scrolls both ways by wheel while preserving reading position and draft, and disables tracking on exit', async () => {
    const app = launch();
    await flush();
    const startup = app.terminal.output.join('');
    expect(startup).toContain('\u001b[?1000h');
    expect(startup).toContain('\u001b[?1006h');
    expect(startup).not.toContain('\u001b[?1006l');
    for (let index = 0; index < 60; index += 1) {
      app.emit({ type: 'emitted', event: { type: 'tool.output', text: `line-${index}` } });
    }
    app.input('unsent draft');
    await flush();
    expect(app.terminal.screen.text()).toContain('line-59');
    expect(app.terminal.screen.text()).not.toContain('Jump to latest message');
    for (let step = 0; step < 6; step += 1) {
      app.input('\u001b[<64;10;5M');
      await vi.advanceTimersByTimeAsync(20);
    }
    await flush();
    const scrolledUp = app.terminal.screen.text();
    expect(scrolledUp).not.toContain('line-59');
    expect(scrolledUp).toContain('↓ Jump to latest message');
    expect(scrolledUp).toContain('unsent draft');
    app.emit({ type: 'emitted', event: { type: 'model.delta', text: 'stream-tail' } });
    await flush();
    expect(app.terminal.screen.text()).not.toContain('stream-tail');
    expect(app.terminal.screen.text()).toContain('↓ Jump to latest message');
    app.input('\u001b[<0;5;3M');
    app.input('\u001b[<32;15;3M');
    app.input('\u001b[<0;15;3m');
    await flush();
    expect(app.terminal.output.join('')).not.toContain('\u001b]52;');
    for (let step = 0; step < 12; step += 1) {
      app.input('\u001b[<65;10;5M');
      await vi.advanceTimersByTimeAsync(20);
    }
    await flush();
    expect(app.terminal.screen.text()).toContain('stream-tail');
    expect(app.terminal.screen.text()).not.toContain('Jump to latest message');
    expect(app.terminal.screen.text()).toContain('unsent draft');
    const beforeExit = app.terminal.output.length;
    app.abort.abort();
    await app.done;
    const teardown = app.terminal.output.slice(beforeExit).join('');
    expect(teardown).toContain('\u001b[?1006l');
    expect(teardown).toContain('\u001b[?1000l');
  });

  it('copies dragged transcript selection via OSC 52 only on explicit Ctrl+X and not on drag release or without selection', async () => {
    const app = launch();
    await flush();
    const token = 'COPY_TARGET_TOKEN';
    app.emit({ type: 'emitted', event: { type: 'tool.output', text: `before ${token} after` } });
    await flush();

    // No active selection: Ctrl+X emits no OSC 52.
    app.input('\u0018');
    await flush();
    expect(app.terminal.output.join('')).not.toContain('\u001b]52;');

    const rows = app.terminal.screen.text().split('\n');
    const rowIndex = rows.findIndex((line) => line.includes(token));
    const colIndex = rows[rowIndex]?.indexOf(token) ?? -1;
    expect(rowIndex).toBeGreaterThanOrEqual(0);
    expect(colIndex).toBeGreaterThanOrEqual(0);
    const startCol = colIndex + 1;
    const endCol = colIndex + token.length;
    const row = rowIndex + 1;

    // Mouse drag selects text without automatic copy (copyOnSelect: false).
    app.input(`\u001b[<0;${startCol};${row}M`);
    app.input(`\u001b[<32;${endCol};${row}M`);
    app.input(`\u001b[<0;${endCol};${row}m`);
    await flush();
    expect(app.terminal.output.join('')).not.toContain('\u001b]52;');

    // Explicit Ctrl+X copies exact selected text via OSC 52.
    const expectedOsc52 = `\u001b]52;c;${Buffer.from(token).toString('base64')}\u0007`;
    const beforeCopy = app.terminal.output.length;
    app.input('\u0018');
    await flush();
    expect(app.terminal.output.slice(beforeCopy).join('')).toContain(expectedOsc52);
    expect(app.terminal.screen.text()).toContain('Copied!');

    // Kitty CSI-u Ctrl+X also copies active selection; key release does not duplicate.
    const beforeKitty = app.terminal.output.length;
    app.input('\u001b[120;5u');
    app.input('\u001b[120;5:3u');
    await flush();
    const kittyOutput = app.terminal.output.slice(beforeKitty).join('');
    expect(kittyOutput.split(expectedOsc52).length - 1).toBe(1);

    app.abort.abort();
    await app.done;
  });
});

describe('runTui attachment boundaries', () => {
  it('does not attach or start a terminal for an already aborted signal', async () => {
    const fake = fakeClient();
    const terminal = createTerminal();
    const abort = new AbortController();
    abort.abort();
    await runTui(fake.client, target, { terminal, signal: abort.signal });
    expect(fake.state.subscriptions).toBe(0);
    expect(terminal.state.starts).toBe(0);
  });

  it('releases a subscription that resolves after detach, without starting the terminal', async () => {
    const fake = fakeClient();
    const terminal = createTerminal();
    const abort = new AbortController();
    let release: (() => void) | undefined;
    const unsubscribed = vi.fn();
    const client: ZedflowClient = {
      ...fake.client,
      subscribe: (_target, receive) => {
        receive({ type: 'snapshot', view: agentView() });
        return new Promise((resolve) => {
          release = () => resolve(unsubscribed);
        });
      },
    };
    const done = runTui(client, target, { terminal, signal: abort.signal });
    abort.abort();
    await done;
    release?.();
    await flush();
    expect(unsubscribed).toHaveBeenCalledTimes(1);
    expect(terminal.state.starts).toBe(0);
  });

  it('rejects invalid initial snapshots and releases the observer without taking terminal ownership', async () => {
    const fake = fakeClient({ ...agentView(), runId: 'wrong' });
    const terminal = createTerminal();
    await expect(runTui(fake.client, target, { terminal })).rejects.toThrow('Mismatched run');
    expect(fake.state.disconnects).toBe(1);
    expect(terminal.state.starts).toBe(0);
  });
});
