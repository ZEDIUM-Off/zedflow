import type { Terminal } from '@earendil-works/pi-tui';
import { TerminalScreen } from './terminal-screen.ts';

export interface FakeTerminal extends Terminal {
  readonly screen: TerminalScreen;
  readonly output: string[];
  readonly state: {
    starts: number;
    stops: number;
    input?: (data: string) => void;
    resize?: () => void;
  };
}

const controls = (): Pick<
  Terminal,
  | 'drainInput'
  | 'moveBy'
  | 'hideCursor'
  | 'showCursor'
  | 'clearLine'
  | 'clearFromCursor'
  | 'clearScreen'
  | 'setTitle'
  | 'setProgress'
  | 'setProgramStatus'
> => ({
  drainInput: () => Promise.resolve(),
  moveBy: () => {},
  hideCursor: () => {},
  showCursor: () => {},
  clearLine: () => {},
  clearFromCursor: () => {},
  clearScreen: () => {},
  setTitle: () => {},
  setProgress: () => {},
  setProgramStatus: () => {},
});

const withDimensions = (terminal: FakeTerminal): FakeTerminal => {
  Object.defineProperties(terminal, {
    columns: { get: () => terminal.screen.columns },
    rows: { get: () => terminal.screen.rows },
  });
  return terminal;
};

export const createTerminal = (): FakeTerminal => {
  const screen = new TerminalScreen();
  const state: FakeTerminal['state'] = { starts: 0, stops: 0 };
  const output: string[] = [];
  return withDimensions({
    ...controls(),
    screen,
    state,
    output,
    kittyProtocolActive: false,
    columns: screen.columns,
    rows: screen.rows,
    start: (input, resize) => {
      state.starts += 1;
      state.input = input;
      state.resize = resize;
    },
    stop: () => {
      state.stops += 1;
      delete state.input;
      delete state.resize;
    },
    write: (data) => {
      output.push(data);
      screen.write(data);
    },
  });
};
