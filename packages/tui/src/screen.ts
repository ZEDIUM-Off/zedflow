import {
  Container,
  Editor,
  ScrollView,
  Text,
  TuiAltScreen,
  VStack,
  type Terminal,
} from '@earendil-works/pi-tui';
import type { RunView } from '@zf/client';
import type { TuiBlock } from './types.ts';
import { TextBlock } from './text-block.ts';
import { editorTheme } from './theme.ts';
import { jsonText, safeText } from './safe-text.ts';

const summary = (view: RunView): string =>
  view.contract?.id === 'agent' && view.contract.version === 1
    ? `Model: ${jsonText(view.data['model'])} | Usage: ${jsonText(view.data['usage']).replaceAll('\n', '')}`
    : `Events: ${view.events.join(', ') || '(read only)'}`;

const layout = (screen: Screen): VStack =>
  new VStack([
    { component: screen.header, shrink: 0, maxSize: 3 },
    { component: screen.scroll, grow: 1, minSize: 1 },
    { component: screen.status, shrink: 0, maxSize: 2 },
    { component: screen.editor, shrink: 1, maxSize: 8, minSize: 3 },
  ]);

export class Screen {
  public readonly tui: TuiAltScreen;
  public readonly editor: Editor;
  public readonly header = new Text('', 0, 0);
  public readonly status = new Text('', 0, 0);
  readonly #log = new Container();
  public readonly scroll = new ScrollView(this.#log, { follow: 'end', primary: true });
  readonly #keys = new Map<string, TextBlock>();

  public constructor(terminal: Terminal) {
    this.tui = new TuiAltScreen(terminal, true, undefined, { mouse: false, copyOnSelect: false });
    this.editor = new Editor(this.tui, editorTheme, { paddingX: 0 });
    this.tui.setLayoutRoot(layout(this));
    this.tui.setFocus(this.editor);
    this.message(
      'Enter send | Shift+Enter/Ctrl+J newline | Up/Down history | PgUp/PgDn scroll | /help | Ctrl+C detach',
    );
  }

  public view(view: RunView): void {
    this.header.setText(
      safeText(
        `${view.machineId} / ${view.runId} | ${view.status} | actor: ${view.actorStatus ?? 'unknown'} | v${view.version}\nState: ${jsonText(view.state)}\n${summary(view)}`,
      ),
    );
    this.tui.requestRender();
  }

  public message(text: string): void {
    this.status.setText(safeText(text));
    this.tui.requestRender();
  }

  public blocks(blocks: readonly TuiBlock[]): void {
    for (const block of blocks) {
      this.#block(block);
    }
    this.#prune();
    this.tui.requestRender();
  }

  #block(block: TuiBlock): void {
    const existing = block.key === undefined ? undefined : this.#keys.get(block.key);
    if (existing) {
      existing.update(block);
      return;
    }
    const component = new TextBlock(block);
    this.#log.addChild(component);
    this.#log.addChild(new Text('', 0, 1));
    if (block.key !== undefined) {
      this.#keys.set(block.key, component);
    }
  }

  #prune(): void {
    while (this.#log.children.length > 400) {
      this.#log.children.splice(0, 2);
    }
    for (const [key, component] of this.#keys) {
      if (!this.#log.children.includes(component)) {
        this.#keys.delete(key);
      }
    }
  }
}
