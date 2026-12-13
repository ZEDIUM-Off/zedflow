import {
  decodePrintableKey,
  getKeybindings,
  SelectList,
  stripTerminalSequences,
  Text,
  truncateToWidth,
  type Component,
  type SelectItem,
} from '@earendil-works/pi-tui';
import { getSelectListTheme } from './pi-components.ts';
import { styledLine } from './rich-text.ts';
import { safeText } from './safe-text.ts';
import type { TuiAuthPrompt, TuiAuthSelectOption } from './types.ts';

const MAX_INPUT_LENGTH = 8_192;

export const cleanAuthLine = (value: string): string =>
  safeText(stripTerminalSequences(value)).replaceAll('\n', ' ').trim();

export const cleanAuthText = (value: string): string => safeText(stripTerminalSequences(value));

const isMasked = (prompt: TuiAuthPrompt): boolean =>
  prompt.type === 'manual_code' || prompt.type === 'secret';

const selectItems = (options: readonly TuiAuthSelectOption[]): SelectItem[] =>
  options.map((option) => ({
    value: option.id,
    label: cleanAuthLine(option.label),
    ...(option.description !== undefined ? { description: cleanAuthLine(option.description) } : {}),
  }));

const createSelectList = (
  options: readonly TuiAuthSelectOption[],
  onSubmit: (value: string) => void,
  onCancel: () => void,
): SelectList => {
  const items = selectItems(options);
  const visible = Math.max(1, Math.min(8, items.length));
  const list = new SelectList(items, visible, getSelectListTheme());
  list.onSelect = ({ value }) => onSubmit(value);
  list.onCancel = onCancel;
  return list;
};

const isSubmitKey = (data: string): boolean =>
  getKeybindings().matches(data, 'tui.input.submit') || data === '\n' || data === '\r';

const isBackspaceKey = (data: string): boolean =>
  getKeybindings().matches(data, 'tui.editor.deleteCharBackward') ||
  data === '\u007f' ||
  data === '\b';

const printableText = (data: string): string => {
  const decoded = decodePrintableKey(data);
  if (decoded !== undefined) {
    return safeText(decoded).replaceAll('\n', '');
  }
  if (data.length === 0 || data.includes('\u001b')) {
    return '';
  }
  return safeText(data).replaceAll('\n', '');
};

/** Transient OAuth prompt widget. Masks callback/secret inputs and wipes buffers on completion. */
export class AuthPromptWidget implements Component {
  readonly #prompt: TuiAuthPrompt;
  readonly #onSubmit: (value: string) => void;
  readonly #onCancel: () => void;
  readonly #select: SelectList | undefined;
  #value = '';

  public constructor(
    prompt: TuiAuthPrompt,
    onSubmit: (value: string) => void,
    onCancel: () => void,
  ) {
    this.#prompt = prompt;
    this.#onSubmit = onSubmit;
    this.#onCancel = onCancel;
    this.#select =
      prompt.type === 'select' ? createSelectList(prompt.options, onSubmit, onCancel) : undefined;
  }

  public handleInput(data: string): void {
    if (getKeybindings().matches(data, 'tui.select.cancel')) {
      this.dispose();
      this.#onCancel();
      return;
    }
    if (this.#select) {
      this.#select.handleInput(data);
      return;
    }
    this.#handleText(data);
  }

  public render(width: number): readonly string[] {
    const lines = this.#select ? this.#renderSelect(width) : this.#renderText(width);
    return lines.map((line) => truncateToWidth(styledLine(line), width));
  }

  public invalidate(): void {
    this.#select?.invalidate();
  }

  public dispose(): void {
    this.#value = '';
  }

  #handleText(data: string): void {
    if (isSubmitKey(data)) {
      const value = this.#value;
      this.#value = '';
      this.#onSubmit(value);
    } else if (isBackspaceKey(data)) {
      this.#value = Array.from(this.#value).slice(0, -1).join('');
    } else if (getKeybindings().matches(data, 'tui.editor.deleteToLineStart')) {
      this.#value = '';
    } else {
      this.#value = (this.#value + printableText(data)).slice(0, MAX_INPUT_LENGTH);
    }
  }

  #renderSelect(width: number): readonly string[] {
    const dim = getSelectListTheme().description;
    return [
      ...new Text(cleanAuthText(this.#prompt.message), 1, 0).render(width),
      '',
      ...(this.#select?.render(width) ?? []),
      '',
      ...new Text(dim('Enter to select · Escape to cancel'), 1, 0).render(width),
    ];
  }

  #renderText(width: number): readonly string[] {
    const dim = getSelectListTheme().description;
    const masked = isMasked(this.#prompt);
    const shown = masked ? '•'.repeat(Array.from(this.#value).length) : cleanAuthLine(this.#value);
    const placeholder =
      this.#prompt.type !== 'select' && this.#prompt.placeholder
        ? cleanAuthLine(this.#prompt.placeholder)
        : undefined;
    const hint = masked
      ? 'Input is masked · Enter to submit · Escape to cancel'
      : 'Enter to submit · Escape to cancel';
    return [
      ...new Text(cleanAuthText(this.#prompt.message), 1, 0).render(width),
      ...(placeholder ? new Text(dim(`e.g., ${placeholder}`), 1, 0).render(width) : []),
      ...new Text(`> ${shown}`, 1, 0).render(width),
      ...new Text(dim(hint), 1, 0).render(width),
    ];
  }
}
