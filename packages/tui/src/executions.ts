import type { PublicEvent, RunView } from '@zf/client';
import type { TuiBlock } from './types.ts';
import { inline } from './presentation.ts';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export class Executions {
  #serial = 0;
  #ordinal = 0;
  #entry: string | undefined;

  public progress(event: PublicEvent): TuiBlock {
    this.#advance();
    this.#entry = inline(event['entry']) || 'codemode';
    return {
      format: 'code',
      key: `code:${this.#serial}`,
      text: this.#entry,
      streaming: event['phase'] === 'running',
    };
  }

  #advance(): void {
    if (!this.#entry) {
      this.#serial += 1;
    }
  }

  public interrupt(): void {
    this.#entry = undefined;
  }

  public snapshot(view: RunView): TuiBlock[] {
    const value = view.data['lastExecution'];
    if (!isRecord(value)) {
      this.#ordinal = 0;
      return [];
    }
    const { ordinal, durationMs, ok } = value;
    if (
      typeof ordinal !== 'number' ||
      ordinal === this.#ordinal ||
      typeof ok !== 'boolean' ||
      typeof durationMs !== 'number'
    ) {
      return [];
    }
    this.#ordinal = ordinal;
    this.#advance();
    const text = this.#entry || `#${ordinal}`;
    this.interrupt();
    return [{ key: `code:${this.#serial}`, text, format: 'code', execution: { durationMs, ok } }];
  }
}
