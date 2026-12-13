import { DynamicBorder, getSelectListTheme } from './pi-components.ts';
import {
  fuzzyFilter,
  getKeybindings,
  Input,
  SelectList,
  Text,
  type Component,
  type SelectItem,
} from '@earendil-works/pi-tui';

interface PickerOptions {
  readonly height: () => number;
  readonly confirm: (model: string) => void;
  readonly cancel: () => void;
  readonly selected: string;
  readonly initial: string;
}

/** ModelSelectorComponent fetches Pi's own provider catalog. Here only the run's page query is authoritative. */
export class ModelPicker implements Component {
  public readonly capturesViewportInput = true;
  readonly #options: PickerOptions;
  readonly #input = new Input();
  readonly #border = new DynamicBorder();
  readonly #items: SelectItem[] = [];
  #list: SelectList;
  #rows = 1;
  #loading = true;
  #moved = false;

  public constructor(options: PickerOptions) {
    this.#options = options;
    this.#input.setValue(options.initial);
    this.#list = this.#build(options.selected);
  }
  public set focused(value: boolean) {
    this.#input.focused = value;
  }
  public get focused(): boolean {
    return this.#input.focused;
  }

  public append(page: SelectItem[], loading: boolean): void {
    const current = this.#list.getSelectedItem()?.value;
    this.#items.push(...page);
    this.#loading = loading;
    this.#list = this.#build(this.#moved ? current : this.#options.selected);
  }

  #build(selected?: string): SelectList {
    const query = this.#input.getValue();
    const items = query
      ? fuzzyFilter(this.#items, query, (item) => `${item.value} ${item.description ?? ''}`)
      : this.#items;
    const theme = getSelectListTheme();
    const list = new SelectList(
      items,
      this.#rows,
      { ...theme, noMatch: () => theme.noMatch('  No matching models') },
      {
        maxPrimaryColumnWidth: 68,
      },
    );
    const index = items.findIndex((item) => item.value === selected);
    if (index >= 0) {
      list.setSelectedIndex(index);
    }
    list.onSelect = ({ value }) => this.#options.confirm(value);
    list.onCancel = this.#options.cancel;
    return list;
  }

  public handleInput(data: string): void {
    this.#moved = true;
    const kb = getKeybindings();
    const navigation = [
      'tui.select.up',
      'tui.select.down',
      'tui.select.confirm',
      'tui.select.cancel',
      'tui.select.pageUp',
      'tui.select.pageDown',
    ] as const;
    if (navigation.some((key) => kb.matches(data, key))) {
      this.#list.handleInput(data);
    } else {
      const previous = this.#input.getValue();
      this.#input.handleInput(data);
      if (previous !== this.#input.getValue()) {
        this.#list = this.#build();
      }
    }
  }

  public render(width: number): readonly string[] {
    const height = this.#options.height();
    this.#resize(height);
    return this.#render(width, height);
  }

  #resize(height: number): void {
    const rows = Math.max(1, Math.min(10, height - (height < 16 ? 8 : 13)));
    if (this.#rows !== rows) {
      this.#rows = rows;
      this.#list = this.#build(this.#list.getSelectedItem()?.value);
    }
  }

  #render(width: number, height: number): readonly string[] {
    const border = this.#border.render(width);
    const body = [...this.#input.render(width), '', ...this.#list.render(width)];
    if (height < 16) {
      return [...border, ...body, ...border];
    }
    const dim = getSelectListTheme().description;
    const label = this.#loading
      ? 'Loading models…'
      : `${this.#items.length} available ${this.#items.length === 1 ? 'model' : 'models'}`;

    const keys = new Text(dim('  Enter to select · Escape to cancel'), 0, 0);
    return [
      ...border,
      '',
      ...new Text(dim(label), 0, 0).render(width),
      '',
      ...body,
      '',
      ...keys.render(width),
      ...border,
    ];
  }

  public invalidate(): void {
    this.#input.invalidate();
    this.#list.invalidate();
  }
}
