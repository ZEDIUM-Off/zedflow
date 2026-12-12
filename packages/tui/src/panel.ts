import { matchesKey, truncateToWidth, type Component } from '@earendil-works/pi-tui';
import type { TuiContext } from './context.ts';
import type { TuiPanel } from './types.ts';
import { sendEvent } from './send.ts';
import { errorText } from './safe-text.ts';
import { styledLine } from './rich-text.ts';

/** A locally installed component owns the keyboard only while its panel is visible. */
export class Panel implements Component {
  public readonly capturesViewportInput = true;
  readonly #context: TuiContext;
  readonly #id: string;
  readonly #component: TuiPanel;
  #closed = false;

  public constructor(context: TuiContext, id: string) {
    this.#context = context;
    this.#id = id;
    const factory = context.extensions.panel(id, context.view());
    if (!factory) {
      throw new Error('No matching local panel');
    }
    this.#component = factory({
      view: context.view,
      close: () => this.#close(),
      requestRender: () => {
        if (this.#active()) {
          context.screen.tui.requestRender();
        }
      },
      send: (event) =>
        sendEvent(context, event, () => {
          if (!this.#active() || !context.extensions.panel(id, context.view())) {
            throw new Error('Inactive panel');
          }
        }),
    });
  }

  #active(): boolean {
    return !this.#closed && !this.#context.closed() && this.#context.screen.dialog === this;
  }

  #close(): void {
    if (this.#active()) {
      this.#context.screen.focus();
    }
  }

  public render(width: number): readonly string[] {
    try {
      if (!this.#context.extensions.panel(this.#id, this.#context.view())) {
        queueMicrotask(() => this.#close());
        return [];
      }
      return this.#component.render(width).map((line) => truncateToWidth(styledLine(line), width));
    } catch (error) {
      return [
        truncateToWidth(
          `Panel ${errorText(this.#id)}: ${errorText(error).replaceAll('\n', ' ')}`,
          width,
        ),
      ];
    }
  }

  public handleInput(data: string): void {
    if (matchesKey(data, 'escape')) {
      return this.#close();
    }
    try {
      this.#component.handleInput?.(data);
    } catch (error) {
      this.#close();
      this.#context.screen.message(errorText(error));
    }
  }

  public invalidate(): void {
    try {
      this.#component.invalidate();
    } catch {
      queueMicrotask(() => this.#close());
    }
  }

  public dispose(): void {
    if (!this.#closed) {
      this.#closed = true;
      try {
        this.#component.dispose?.();
      } catch (error) {
        if (!this.#context.closed()) {
          this.#context.screen.message(errorText(error));
        }
      }
    }
  }
}
