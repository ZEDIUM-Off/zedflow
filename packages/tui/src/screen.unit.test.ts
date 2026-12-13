import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { agentView } from '../tests/support/fake-client.ts';
import { createTerminal } from '../tests/support/fake-terminal.ts';
import { Screen } from './screen.ts';

const flush = () => vi.advanceTimersByTimeAsync(40);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('enables SGR mouse tracking on start, disables it on stop, and keeps copyOnSelect off', async () => {
  const terminal = createTerminal();
  const screen = new Screen(terminal);
  screen.view(agentView());
  screen.tui.start();
  await flush();
  const started = terminal.output.join('');
  expect(screen.tui.getCopyOnSelect()).toBe(false);
  expect(started).toContain('\u001b[?1000h');
  expect(started).toContain('\u001b[?1006h');
  expect(started).not.toContain('\u001b[?1006l');
  const beforeStop = terminal.output.length;
  screen.tui.stop();
  const stopped = terminal.output.slice(beforeStop).join('');
  expect(stopped).toContain('\u001b[?1006l');
  expect(stopped).toContain('\u001b[?1000l');
});

test('uses auto wheel acceleration and renders clickable jump-to-latest indicator away from end', async () => {
  const terminal = createTerminal();
  const screen = new Screen(terminal);
  screen.view(agentView());
  screen.blocks(Array.from({ length: 60 }, (_, index) => ({ text: `item-${index}` })));
  screen.tui.start();
  await flush();
  const bottom = screen.tui.viewportTop;
  expect(bottom).toBeGreaterThan(20);
  expect(screen.tui.isFollowingOutput).toBe(true);
  expect(terminal.screen.text()).not.toContain('Jump to latest message');
  for (let step = 0; step < 3; step += 1) {
    terminal.state.input?.('\u001b[<64;10;5M');
    await vi.advanceTimersByTimeAsync(20);
  }
  await flush();
  const moved = bottom - screen.tui.viewportTop;
  const nativeMacWheel =
    process.platform === 'darwin' &&
    process.env['SSH_CONNECTION'] === undefined &&
    process.env['SSH_CLIENT'] === undefined &&
    process.env['SSH_TTY'] === undefined;
  expect(nativeMacWheel ? moved === 3 : moved > 3).toBe(true);
  expect(screen.tui.isFollowingOutput).toBe(false);
  expect(terminal.screen.text()).toContain('↓ Jump to latest message');
  const rows = terminal.screen.text().split('\n');
  const rowIndex = rows.findIndex((line) => line.includes('↓ Jump to latest message'));
  const columnIndex = rows[rowIndex]?.indexOf('↓') ?? -1;
  expect(rowIndex).toBeGreaterThanOrEqual(0);
  expect(columnIndex).toBeGreaterThanOrEqual(0);
  terminal.state.input?.(`\u001b[<0;${columnIndex + 1};${rowIndex + 1}M`);
  terminal.state.input?.(`\u001b[<0;${columnIndex + 1};${rowIndex + 1}m`);
  await flush();
  expect(screen.tui.isFollowingOutput).toBe(true);
  expect(terminal.screen.text()).not.toContain('Jump to latest message');
  screen.tui.stop();
});
