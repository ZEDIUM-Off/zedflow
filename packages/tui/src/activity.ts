import { getSelectListTheme } from '@earendil-works/pi-coding-agent';
import { Container, Loader, Text, type TUI } from '@earendil-works/pi-tui';
import type { RunView } from '@zf/client';
import { inline, inTurn } from './presentation.ts';

/** Owned by the attachment. No timer survives a failed start or detach. */
export class Activity extends Container {
  readonly #ui: TUI;
  #spinner: Loader | undefined;
  public constructor(ui: TUI) {
    super();
    this.#ui = ui;
  }

  public view(view: RunView): void {
    this.clear();
    const theme = getSelectListTheme();
    if (inTurn(view.state) && view.live) {
      this.#spinner ??= new Loader(
        this.#ui,
        theme.selectedText,
        theme.description,
        'Working… (esc to interrupt)',
      );
      this.addChild(this.#spinner);
    } else {
      this.stop();
    }
    const pending = view.data['pendingCount'];
    if (typeof pending === 'number' && pending > 0) {
      this.addChild(new Text(`Steering · ${pending} queued`, 1, 0));
    }
    const reason = inline(view.data['stopReason']);
    if (reason) {
      this.addChild(new Text(`Run ended · ${reason.replaceAll('_', ' ')}`, 1, 0));
    }
  }

  public stop(): void {
    this.#spinner?.stop();
    this.#spinner = undefined;
  }
}
