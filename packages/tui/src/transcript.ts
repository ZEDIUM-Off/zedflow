import { Container, Spacer, type TUI, type Component } from '@earendil-works/pi-tui';
import type { TuiBlock } from './types.ts';
import { prepareTheme } from './presentation.ts';
import { RichText } from './rich-text.ts';
import { CodeCard } from './code-card.ts';
import { TextBlock } from './text-block.ts';

interface Entry {
  readonly component: Component;
  readonly update: (block: TuiBlock) => void;
  readonly card?: CodeCard;
  readonly key?: string;
}

const createEntry = (block: TuiBlock, ui: TUI): Entry => {
  if (block.format && block.format !== 'text') {
    prepareTheme();
  }
  if (block.format === 'code') {
    const card = new CodeCard(ui, block.key ?? 'code');
    card.update(block);
    return { component: card.component, card, update: (next) => card.update(next) };
  }
  if (block.format === 'user' || block.format === 'assistant') {
    const component = new RichText();
    component.update(block);
    return { component, update: (next) => component.update(next) };
  }
  const component = new TextBlock(block);
  return { component, update: (next) => component.update(next) };
};

export class Transcript extends Container {
  readonly #ui: TUI;
  readonly #entries: Entry[] = [];
  #expanded = false;

  public constructor(ui: TUI) {
    super();
    this.#ui = ui;
  }

  public push(block: TuiBlock): void {
    const existing =
      block.key === undefined ? undefined : this.#entries.find(({ key }) => key === block.key);
    if (existing) {
      existing.update(block);
      return;
    }
    const item = createEntry(block, this.#ui);
    item.card?.component.setExpanded(this.#expanded);
    this.#entries.push(block.key ? { ...item, key: block.key } : item);
    this.addChild(new Spacer(['assistant', 'code'].includes(block.format ?? '') ? 0 : 1));
    this.addChild(item.component);
    if (this.#entries.length > 200) {
      this.children.splice(0, 2);
      this.#entries.shift();
    }
  }

  public override clear(): void {
    super.clear();
    this.#entries.length = 0;
  }

  public expand(expanded: boolean): void {
    this.#expanded = expanded;
    for (const entry of this.#entries) {
      entry.card?.component.setExpanded(expanded);
    }
  }

  public interrupt(): void {
    for (const entry of this.#entries) {
      entry.card?.interrupt();
    }
  }

  public workspace(): string {
    return (
      this.#entries.flatMap(({ card }) => (card ? [card.label] : [])).join('\n') ||
      'No CodeCall activity in this terminal.'
    );
  }
}
