import { AssistantMessageComponent, UserMessageComponent } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences, type Component } from '@earendil-works/pi-tui';
import { safeText } from './safe-text.ts';
import type { TuiBlock } from './types.ts';

const escape = String.fromCharCode(27);
const styles = new RegExp(`(${escape}\\[[0-9;:]*m)`, 'gu');

/** Keep SGR styles, not terminal instructions synthesized by Markdown entities or links. */
export const styledLine = (line: string): string =>
  line
    .split(styles)
    .map((part, index) =>
      index % 2 ? part : safeText(stripTerminalSequences(part)).replaceAll('\n', ' '),
    )
    .join('');

// The message is render-only. Usage comes from the cumulative run projection, never this adapter.
const message = (text: string): Parameters<AssistantMessageComponent['updateContent']>[0] => ({
  role: 'assistant',
  content: [{ type: 'text', text }],
  api: 'zedflow',
  provider: 'zedflow',
  model: 'agent',
  stopReason: 'stop',
  timestamp: 0,
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});

export class RichText implements Component {
  readonly #reply = new AssistantMessageComponent(undefined, true);
  #component: Component = this.#reply;
  #text = '';
  #previous: readonly string[] | undefined;
  #lines: readonly string[] = [];

  public update(block: TuiBlock): void {
    this.#text = safeText(block.append ? this.#text + block.text : block.text);
    if (block.format === 'user') {
      this.#component = new UserMessageComponent(this.#text);
    } else {
      this.#reply.updateContent(message(this.#text), block.streaming ?? false);
    }
  }

  public render(width: number): readonly string[] {
    const lines = this.#component.render(width);
    if (this.#previous !== lines) {
      this.#previous = lines;
      this.#lines = lines.map(styledLine);
    }
    return this.#lines;
  }

  public invalidate(): void {
    this.#component.invalidate();
  }
}
