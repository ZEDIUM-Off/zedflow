import { ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { Text, type TUI } from '@earendil-works/pi-tui';
import { inline } from './presentation.ts';
import type { TuiBlock } from './types.ts';

/** A Pi execution shell with a public CodeCall summary, never executable tool arguments. */
export class CodeCard {
  public readonly component: ToolExecutionComponent;
  public label = '';
  #detail = '';
  #entry = '';
  #pending = true;
  readonly #phases = new Set<string>();

  public constructor(tui: TUI, key: string) {
    this.component = new ToolExecutionComponent(
      'codeCall',
      key,
      {},
      { showImages: false },
      {
        renderCall: (_args, theme) => new Text(`${theme.bold('CodeCall')} ${this.label}`, 0, 0),
        renderResult: (_result, { expanded }, theme) =>
          new Text(expanded ? theme.fg('toolOutput', this.#detail) : '', 0, 0),
      },
      tui,
      '',
    );
    this.component.markExecutionStarted();
  }

  public update(block: TuiBlock): void {
    this.#entry = inline(block.text);
    const result = block.execution;
    if (result) {
      const state = result.ok ? 'completed' : 'failed';
      this.#show(`${state} · ${Math.round(result.durationMs)} ms`, !result.ok);
    } else {
      this.#show(block.streaming ? 'running' : 'checking');
    }
  }

  public interrupt(): void {
    if (this.#pending) {
      this.#show('interrupted', true);
    }
  }

  #show(phase: string, failure?: boolean): void {
    this.#phases.add(phase);
    this.#pending = failure === undefined;
    this.label = `${this.#entry} · ${phase}`;
    this.#detail = `  ${[...this.#phases].join(' → ')}`;
    this.component.updateResult({ content: [], isError: failure ?? false }, this.#pending);
  }
}
