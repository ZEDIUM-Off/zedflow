import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { agentView, fakeClient } from '../tests/support/fake-client.ts';
import { createTerminal } from '../tests/support/fake-terminal.ts';
import type { TuiContext } from './context.ts';
import { Extensions } from './extensions.ts';
import { Input } from './input.ts';
import { Screen } from './screen.ts';

const flush = () => vi.advanceTimersByTimeAsync(40);

const setup = () => {
  const terminal = createTerminal();
  const screen = new Screen(terminal);
  const view = agentView();
  screen.view(view);
  const fake = fakeClient(view);
  let closed = false;
  const context: TuiContext = {
    client: fake.client,
    target: { projectId: 'project', runId: view.runId },
    screen,
    extensions: new Extensions([]),
    view: () => view,
    exit: () => {
      closed = true;
    },
    closed: () => closed,
  };
  const input = new Input(context);
  return { terminal, screen, input, close: () => (closed = true) };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('copies active selection on Ctrl+X only outside dialogs and overlays and ignores key release', async () => {
  const { screen, input } = setup();
  let selected = false;
  vi.spyOn(screen.tui, 'hasActiveSelection').mockImplementation(() => selected);
  const copy = vi.spyOn(screen.tui, 'copyActiveSelectionToClipboard').mockResolvedValue(true);

  expect(input.receive('\u0018')).toBeUndefined();
  expect(copy).not.toHaveBeenCalled();

  selected = true;
  expect(input.receive('\u001b[120;5:3u')).toBeUndefined();
  expect(copy).not.toHaveBeenCalled();

  expect(input.receive('\u0018')).toEqual({ consume: true });
  expect(copy).toHaveBeenCalledTimes(1);

  expect(input.receive('\u001b[120;5u')).toEqual({ consume: true });
  expect(copy).toHaveBeenCalledTimes(2);

  screen.dialog = { render: () => ['dialog'], invalidate: () => {} };
  expect(input.receive('\u0018')).toBeUndefined();
  expect(copy).toHaveBeenCalledTimes(2);
  screen.dialog = undefined;

  vi.spyOn(screen.tui, 'hasOverlay').mockReturnValue(true);
  expect(input.receive('\u0018')).toBeUndefined();
  expect(copy).toHaveBeenCalledTimes(2);
  await flush();
});

test('catches clipboard copy rejection without unhandled rejection and reports status error', async () => {
  const { terminal, screen, input } = setup();
  vi.spyOn(screen.tui, 'hasActiveSelection').mockReturnValue(true);
  vi.spyOn(screen.tui, 'copyActiveSelectionToClipboard').mockRejectedValue(
    new Error('clipboard unavailable'),
  );
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  try {
    screen.tui.start();
    expect(input.receive('\u0018')).toEqual({ consume: true });
    await flush();
    expect(unhandled).not.toHaveBeenCalled();
    expect(terminal.screen.text()).toContain('clipboard unavailable');
  } finally {
    screen.tui.stop();
    process.off('unhandledRejection', unhandled);
  }
});
