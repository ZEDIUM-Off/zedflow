import { ProcessTerminal } from '@earendil-works/pi-tui';
import type { RunTarget, ZedflowClient } from '@zf/client';
import type { TuiOptions } from './types.ts';
import type { TuiContext } from './context.ts';
import { Screen } from './screen.ts';
import { Extensions } from './extensions.ts';
import { Input } from './input.ts';
import { Attachment } from './attachment.ts';

/** Resolves on detach, rejects on attachment failure. Never owns execution lifetime. */
export const runTui = async (
  client: ZedflowClient,
  target: RunTarget,
  options: TuiOptions = {},
): Promise<void> => {
  if (!options.signal?.aborted) {
    await new Session(client, target, options).run();
  }
};

class Session {
  readonly #options: TuiOptions;
  readonly #context: TuiContext;
  readonly #attachment: Attachment;
  #closed = false;
  #started = false;
  #removeInput: (() => void) | undefined;
  #finish: (() => void) | undefined;
  #reject: ((error: unknown) => void) | undefined;
  readonly #completion = new Promise<void>((resolve, reject) => {
    this.#finish = resolve;
    this.#reject = reject;
  });

  public constructor(client: ZedflowClient, target: RunTarget, options: TuiOptions) {
    this.#options = options;
    this.#context = {
      client,
      target,
      screen: new Screen(options.terminal ?? new ProcessTerminal(), options),
      extensions: new Extensions(options.extensions ?? []),
      ...(options.auth ? { auth: options.auth } : {}),
      view: () => this.#attachment.view(),
      exit: this.#exit,
      closed: () => this.#closed,
    };
    this.#attachment = new Attachment(this.#context, this.#fail);
  }

  public async run(): Promise<void> {
    this.#options.signal?.addEventListener('abort', this.#exit, { once: true });
    try {
      await Promise.race([this.#attachment.open(), this.#completion]);
      if (!this.#closed) {
        this.#start();
        await this.#completion;
      }
    } finally {
      this.#dispose();
    }
  }

  #dispose(): void {
    this.#closed = true;
    this.#options.signal?.removeEventListener('abort', this.#exit);
    this.#removeInput?.();
    this.#attachment.close();
    this.#context.screen.activity.stop();
    this.#context.screen.releaseDialog();
    if (this.#started) {
      this.#context.screen.tui.stop();
    }
  }

  #start(): void {
    const input = new Input(this.#context);
    this.#removeInput = this.#context.screen.tui.addInputListener(input.receive);
    this.#started = true;
    this.#context.screen.tui.start();
  }

  readonly #exit = (): void => {
    this.#closed = true;
    this.#finish?.();
  };

  readonly #fail = (error: unknown): void => {
    this.#closed = true;
    this.#reject?.(error);
  };
}
