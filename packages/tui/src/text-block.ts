import { Markdown, Text, stripTerminalSequences, type Component } from '@earendil-works/pi-tui';
import type { TuiBlock } from './types.ts';
import { safeText } from './safe-text.ts';
import { markdownTheme } from './theme.ts';

/** Sanitize both sides of Markdown parsing: entities and links can introduce controls too. */
export class TextBlock implements Component {
  #text: string;
  readonly #component: Markdown | Text;

  public constructor(block: TuiBlock) {
    this.#text = safeText(block.text);
    this.#component =
      block.format === 'markdown'
        ? new Markdown(this.#text, 0, 0, markdownTheme)
        : new Text(this.#text, 0, 0);
  }

  public update(block: TuiBlock): void {
    this.#text = safeText(block.append ? this.#text + block.text : block.text);
    this.#component.setText(this.#text);
  }

  public render(width: number): readonly string[] {
    return this.#component.render(width).map((line) => safeText(stripTerminalSequences(line)));
  }

  public invalidate(): void {
    this.#component.invalidate();
  }
}
