import { ThinkingSelectorComponent, getSelectListTheme } from '@earendil-works/pi-coding-agent';
import { Text, getKeybindings, setKeybindings } from '@earendil-works/pi-tui';
import type { TuiContext } from './context.ts';
import { bindings } from './editor.ts';
import { levels, thinking } from './presentation.ts';
import { errorText } from './safe-text.ts';
import { sendEvent } from './send.ts';

export const selectThinking = (context: TuiContext): void => {
  const { screen } = context;
  const close = (): void => screen.focus();
  const choose = (level: string): void => {
    close();
    void sendEvent(context, { type: 'SET_THINKING', thinking: level }).catch((error: unknown) => {
      if (!context.closed()) {
        screen.message(errorText(error));
      }
    });
  };
  const previous = getKeybindings();
  try {
    setKeybindings(bindings);
    const picker = new ThinkingSelectorComponent(
      thinking(context.view()),
      [...levels],
      choose,
      close,
    );
    // Pi advertises a persistent default even without onSelectAsDefault. This run only accepts a live choice.
    picker.children.splice(
      -2,
      1,
      new Text(getSelectListTheme().description('  Enter to select · Escape to cancel'), 0, 0),
    );
    screen.focus(screen.tui.terminal.rows >= 22 ? picker : picker.getSelectList());
  } finally {
    setKeybindings(previous);
  }
};

export const cycleThinking = (context: TuiContext): Promise<void> => {
  const next = (levels.indexOf(thinking(context.view())) + 1) % levels.length;
  return sendEvent(context, { type: 'SET_THINKING', thinking: levels[next] });
};
