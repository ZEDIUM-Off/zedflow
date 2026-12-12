import { connectRun, type RunConnection, type RunUpdate, type RunView } from '@zf/client';
import type { TuiContext } from './context.ts';

/** An attachment owns observation only. Recovery never sends a workflow event. */
export class Attachment {
  readonly #context: TuiContext;
  readonly #fail: (error: unknown) => void;
  #connection: RunConnection | undefined;
  #unsubscribe: (() => void) | undefined;
  #current: RunView | undefined;
  #recovering = false;

  public constructor(context: TuiContext, fail: (error: unknown) => void) {
    this.#context = context;
    this.#fail = fail;
  }

  public view = (): RunView => {
    if (!this.#current) {
      throw new Error('No initial run snapshot');
    }
    return this.#recovering ? { ...this.#current, interactive: false, events: [] } : this.#current;
  };

  public async open(): Promise<void> {
    const connection = await connectRun(this.#context.client, this.#context.target);
    if (this.#context.closed()) {
      connection.disconnect();
      return;
    }
    this.#connection = connection;
    this.#recovering = false;
    this.#snapshot(connection.view.get());
    this.#unsubscribe = connection.updates.subscribe(this.#receive);
  }

  public close(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    this.#connection?.disconnect();
    this.#connection = undefined;
  }

  readonly #receive = (update: RunUpdate): void => {
    if (this.#context.closed()) {
      return;
    }
    try {
      this.#update(update);
    } catch (error) {
      this.#fail(error);
    }
  };

  #update(update: RunUpdate): void {
    if (update.type === 'gap') {
      if (!this.#recovering) {
        void this.#recover(update.dropped).catch(this.#fail);
      }
    } else if (update.type === 'snapshot') {
      this.#snapshot(update.view);
    } else {
      this.#context.screen.blocks(this.#context.extensions.event(update.event, this.view()));
    }
  }

  #snapshot(view: RunView): void {
    this.#current = view;
    this.#context.screen.view(view);
    this.#context.screen.blocks(this.#context.extensions.view(view));
  }

  async #recover(dropped: number): Promise<void> {
    this.#recovering = true;
    this.close();
    this.#context.screen.blocks(this.#context.extensions.reset());
    this.#context.screen.blocks([
      {
        text: `Gap: ${dropped} update(s) lost. Reattaching; transient output cannot be reconstructed.`,
      },
    ]);
    await this.open();
  }
}
