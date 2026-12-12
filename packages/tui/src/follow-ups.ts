import { Container, Text, truncateToWidth } from '@earendil-works/pi-tui';
import type { RunView } from '@zf/client';
import { inTurn } from './presentation.ts';
import { safeText, errorText } from './safe-text.ts';
import type { TuiContext } from './context.ts';
import { sendEvent } from './send.ts';

/** Local composition only. Never turn a follow-up into steering or retry an uncertain send. */
export class FollowUps extends Container {
  readonly #texts: string[] = [];
  #turn: number | undefined;
  #awaitingStart = false;

  public queue(view: RunView, text: string): void {
    if (this.#texts.length >= 16) {
      throw new Error('Follow-up queue full');
    }
    if (!view.interactive || !inTurn(view.state) || typeof view.data['turnCount'] !== 'number') {
      throw new Error('No active turn');
    }
    if (this.#texts.length && this.#turn === undefined) {
      throw new Error('Edit paused follow-ups with alt+up first');
    }
    this.#texts.push(safeText(text));
    this.#turn = view.data['turnCount'];
    this.#awaitingStart = false;
    this.#display();
  }

  public restore(): string {
    this.#turn = undefined;
    this.clear();
    return this.#texts.splice(0).join('\n\n');
  }

  public pause(): void {
    this.#turn = undefined;
    this.#display();
  }

  public observe(context: TuiContext, view: RunView): void {
    if (this.#turn === undefined) {
      return;
    }
    if (!view.interactive || view.data['turnFailed']) {
      return this.pause();
    }
    this.#advance(context, view, this.#turn);
  }

  #advance(context: TuiContext, view: RunView, turn: number): void {
    if (inTurn(view.state) || view.state === 'compacting') {
      this.#awaitingStart = false;
      return;
    }
    if (this.#awaitingStart && view.state === 'idle' && view.data['turnCount'] === turn) {
      return;
    }
    if (view.state !== 'idle' || view.data['turnCount'] !== turn + 1) {
      return this.pause();
    }
    this.#next(context, turn + 1);
  }

  #next(context: TuiContext, turn: number): void {
    const text = this.#texts.shift();
    if (!text) {
      return this.pause();
    }
    this.#turn = this.#texts.length ? turn : undefined;
    this.#awaitingStart = true;
    this.#display();
    void sendEvent(context, { type: 'PROMPT', text }).catch((error: unknown) => {
      this.#texts.unshift(text);
      this.pause();
      if (!context.closed()) {
        context.screen.message(errorText(error));
      }
    });
  }

  #display(): void {
    this.clear();
    const [first] = this.#texts;
    if (!first) {
      return;
    }
    const label = this.#turn === undefined ? 'Paused' : 'Follow-up';
    this.addChild(
      new Text(
        truncateToWidth(
          `${label} (${this.#texts.length}) · alt+up to edit: ${first.replaceAll('\n', ' ')}`,
          100,
        ),
        1,
        0,
      ),
    );
  }
}
