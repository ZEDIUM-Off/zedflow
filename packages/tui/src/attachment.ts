import { connectRun, type RunConnection, type RunUpdate, type RunView } from '@zf/client';
import { invalidateSends } from './send.ts';
import { jsonText } from './safe-text.ts';
import type { TuiContext } from './context.ts';

/** An attachment owns observation only. Recovery never sends a workflow event. */
export class Attachment {
  readonly #context: TuiContext;
  readonly #fail: (error: unknown) => void;
  #connection: RunConnection | undefined;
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
    let attached = false;
    let interrupted = false;
    const connection = await connectRun(this.#context.client, this.#context.target, (update) => {
      if (!attached && update.type === 'gap') {
        interrupted = true;
      }
      if (!interrupted) {
        this.#receive(update);
      }
    });
    attached = true;
    if (interrupted) {
      connection.disconnect();
      throw new Error('Gap during attachment. Reconnect for a fresh snapshot.');
    }
    if (this.#context.closed()) {
      connection.disconnect();
      return;
    }
    this.#connection = connection;
    this.#recovering = false;
  }

  public close(): void {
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
      const { screen, extensions } = this.#context;
      const blocks = extensions.event(update.event, this.view());
      if (screen.inspecting && !blocks.length) {
        screen.diagnostics.push({ text: jsonText(update.event) });
        screen.tui.requestRender();
      } else {
        screen.blocks(blocks);
      }
    }
  }

  #snapshot(view: RunView): void {
    this.#current = view;
    this.#context.screen.view(view);
    this.#context.screen.blocks(this.#context.extensions.view(view));
    this.#context.screen.settle(view);
    this.#context.screen.followUps.observe(this.#context, view);
  }

  async #recover(dropped: number): Promise<void> {
    this.#recovering = true;
    invalidateSends(this.#context);
    this.#context.screen.focus();
    this.#context.screen.transcript.interrupt();
    this.#context.screen.followUps.pause();
    this.close();
    this.#context.screen.blocks(this.#context.extensions.reset());
    this.#context.screen.blocks([
      {
        text: `Gap: ${dropped} update(s) lost. Reattaching; transient output cannot be reconstructed.`,
      },
    ]);
    // Finish delivering this gap before installing a listener on the same live source.
    await Promise.resolve();
    if (!this.#context.closed()) {
      await this.open();
    }
  }
}
