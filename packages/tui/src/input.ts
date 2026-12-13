import { isKeyRelease, matchesKey, type TuiInputListenerResult } from '@earendil-works/pi-tui';
import type { TuiContext } from './context.ts';
import { bindings } from './editor.ts';
import { bindShortcuts } from './shortcuts.ts';
import { isAgent } from './presentation.ts';
import { execute } from './commands.ts';
import { errorText, safeText } from './safe-text.ts';

const printable = (data: string): TuiInputListenerResult =>
  data.charCodeAt(0) >= 32 && data.charCodeAt(0) !== 127 ? { data: safeText(data) } : undefined;

export class Input {
  readonly #context: TuiContext;
  #cleared = -Infinity;
  #paste: string | undefined;

  public constructor(context: TuiContext) {
    this.#context = context;
    context.screen.editor.onSubmit = this.#submit;
    bindShortcuts(context);
  }

  public receive = (data: string): TuiInputListenerResult => {
    if (this.#paste !== undefined || data.includes('\u001b[200~')) {
      this.#pasted(data);
      return { consume: true };
    }
    if (matchesKey(data, 'ctrl+c')) {
      this.#clear();
      return { consume: true };
    }
    if (this.#context.screen.dialog || this.#context.screen.tui.hasOverlay()) {
      return printable(data);
    }
    return this.#shortcut(data) ? { consume: true } : printable(data);
  };

  #shortcut(data: string): boolean {
    if (this.#shouldCopySelection(data)) {
      this.#copySelection();
      return true;
    }
    if (!isAgent(this.#context.view()) && matchesKey(data, 'ctrl+d')) {
      this.#context.exit();
      return true;
    }
    return false;
  }

  #shouldCopySelection(data: string): boolean {
    return (
      !isKeyRelease(data) &&
      bindings.matches(data, 'app.message.copy') &&
      this.#context.screen.tui.hasActiveSelection()
    );
  }

  #copySelection(): void {
    void this.#context.screen.tui.copyActiveSelectionToClipboard().catch((error: unknown) => {
      if (!this.#context.closed()) {
        this.#context.screen.message(errorText(error));
      }
    });
  }

  #clear(): void {
    const { screen } = this.#context;
    if (screen.dialog) {
      screen.focus();
    } else if (!isAgent(this.#context.view()) || Date.now() - this.#cleared < 500) {
      this.#context.exit();
    } else {
      this.#cleared = Date.now();
      screen.editor.setText('');
      screen.tui.requestRender();
    }
  }

  readonly #submit = (text: string): void => {
    if (!text.trim() || this.#context.closed()) {
      return;
    }
    this.#context.screen.message('');
    this.#context.screen.scroll.scrollToEnd();
    this.#context.screen.editor.addToHistory(safeText(text));
    void execute(this.#context, text).catch((error: unknown) => {
      if (!this.#context.closed()) {
        this.#context.screen.message(errorText(error));
      }
    });
  };

  #pasted(data: string): void {
    const start = data.indexOf('\u001b[200~');
    const content = start < 0 ? data : data.slice(start + 6);
    const end = content.indexOf('\u001b[201~');
    this.#paste = ((this.#paste ?? '') + (end < 0 ? content : content.slice(0, end))).slice(
      0,
      65_536,
    );
    if (end >= 0) {
      const { screen } = this.#context;
      const text = safeText(this.#paste.replace(/\r\n?/gu, '\n'));
      if (screen.dialog) {
        screen.dialog.handleInput?.(text.replaceAll('\n', ' '));
      } else {
        screen.editor.handleInput(`\u001b[200~${text}\u001b[201~`);
      }
      this.#paste = undefined;
      screen.tui.requestRender();
    }
  }
}
