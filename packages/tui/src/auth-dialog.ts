import {
  getKeybindings,
  setKeybindings,
  truncateToWidth,
  type Focusable,
  type TUI,
} from '@earendil-works/pi-tui';
import { LoginDialogComponent } from './pi-components.ts';
import { AuthPromptWidget, cleanAuthLine, cleanAuthText } from './auth-prompt.ts';
import { bindings } from './editor.ts';
import { styledLine } from './rich-text.ts';
import type {
  TuiAuthEvent,
  TuiAuthInfoLink,
  TuiAuthPrompt,
  TuiAuthProvider,
  TuiPanel,
} from './types.ts';

interface PendingPrompt {
  readonly widget: AuthPromptWidget;
  readonly reject: (error: Error) => void;
  readonly detach?: () => void;
}

const cleanUrl = (value: string): string => cleanAuthLine(value).replace(/\s+/gu, '');

const cleanLinks = (
  links: readonly TuiAuthInfoLink[] | undefined,
): readonly TuiAuthInfoLink[] | undefined =>
  links?.map((link) => ({
    url: cleanUrl(link.url),
    ...(link.label !== undefined ? { label: cleanAuthLine(link.label) } : {}),
  }));

const mergeLines = (
  dialogLines: readonly string[],
  promptLines: readonly string[],
): readonly string[] => {
  if (dialogLines.length < 2) {
    return [...dialogLines, ...promptLines];
  }
  return [...dialogLines.slice(0, -1), '', ...promptLines, ...dialogLines.slice(-1)];
};

const withDialogBindings = <T>(run: () => T): T => {
  const previous = getKeybindings();
  setKeybindings(bindings);
  try {
    return run();
  } finally {
    setKeybindings(previous);
  }
};

const applyAuthEvent = (dialog: LoginDialogComponent, event: TuiAuthEvent): void => {
  if (event.type === 'auth_url') {
    const instructions =
      event.instructions !== undefined ? cleanAuthText(event.instructions) : undefined;
    dialog.showAuth(cleanUrl(event.url), instructions);
  } else if (event.type === 'device_code') {
    dialog.showDeviceCode({
      ...event,
      userCode: cleanAuthLine(event.userCode),
      verificationUri: cleanUrl(event.verificationUri),
    });
    dialog.showWaiting('Waiting for authentication...');
  } else if (event.type === 'info') {
    dialog.showInfo(cleanAuthText(event.message), cleanLinks(event.links));
  } else {
    dialog.showProgress(cleanAuthLine(event.message));
  }
};

/** Wraps Pi's LoginDialogComponent with sanitized notifications, masked prompts, and strict cancellation. */
export class AuthLoginDialog implements TuiPanel, Focusable {
  public readonly capturesViewportInput = true;
  public readonly signal: AbortSignal;
  readonly #tui: TUI;
  readonly #abort = new AbortController();
  readonly #dialog: LoginDialogComponent;
  readonly #onCancel: () => void;
  #prompt: PendingPrompt | undefined;
  #closed = false;
  #focused = false;

  public constructor(tui: TUI, provider: TuiAuthProvider, onCancel: () => void) {
    this.#tui = tui;
    this.#onCancel = onCancel;
    this.signal = this.#abort.signal;
    const providerName = cleanAuthLine(provider.name);
    const title = provider.loginLabel ? cleanAuthLine(provider.loginLabel) : undefined;
    this.#dialog = withDialogBindings(
      () =>
        new LoginDialogComponent(
          tui,
          cleanAuthLine(provider.id),
          () => this.#cancel(),
          providerName,
          title,
        ),
    );
  }

  public get focused(): boolean {
    return this.#focused;
  }

  public set focused(value: boolean) {
    this.#focused = value;
    this.#dialog.focused = value;
  }

  public notify(event: TuiAuthEvent): void {
    if (this.#closed || this.signal.aborted) {
      return;
    }
    withDialogBindings(() => applyAuthEvent(this.#dialog, event));
  }

  public prompt(prompt: TuiAuthPrompt): Promise<string> {
    if (this.#closed || this.signal.aborted || prompt.signal?.aborted) {
      return Promise.reject(new Error('Login cancelled'));
    }
    this.#clearPrompt(new Error('Login cancelled'));
    return new Promise<string>((resolve, reject) => {
      const onAbort = (): void => this.#clearPrompt(new Error('Login cancelled'));
      prompt.signal?.addEventListener('abort', onAbort, { once: true });
      const detach = prompt.signal
        ? (): void => prompt.signal?.removeEventListener('abort', onAbort)
        : undefined;
      const widget = new AuthPromptWidget(
        prompt,
        (value) => {
          this.#clearPrompt();
          resolve(value);
        },
        () => this.#cancel(),
      );
      this.#prompt = { widget, reject, ...(detach ? { detach } : {}) };
      this.#tui.requestRender();
    });
  }

  public render(width: number): readonly string[] {
    const dialogLines = this.#dialog
      .render(width)
      .map((line) => truncateToWidth(styledLine(line), width));
    return this.#prompt ? mergeLines(dialogLines, this.#prompt.widget.render(width)) : dialogLines;
  }

  public handleInput(data: string): void {
    if (this.#closed || this.signal.aborted) {
      return;
    }
    withDialogBindings(() => {
      if (getKeybindings().matches(data, 'tui.select.cancel')) {
        this.#cancel();
      } else if (this.#prompt && !getKeybindings().matches(data, 'app.message.copy')) {
        this.#prompt.widget.handleInput(data);
      } else {
        this.#dialog.handleInput(data);
      }
    });
    this.#tui.requestRender();
  }

  public invalidate(): void {
    this.#dialog.invalidate();
    this.#prompt?.widget.invalidate();
  }

  public dispose(): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    this.#clearPrompt(new Error('Login cancelled'));
    this.#abort.abort();
    this.#dialog.focused = false;
  }

  #cancel(): void {
    const wasOpen = !this.#closed;
    this.dispose();
    if (wasOpen) {
      this.#onCancel();
    }
  }

  #clearPrompt(error?: Error): void {
    const active = this.#prompt;
    if (!active) {
      return;
    }
    this.#prompt = undefined;
    active.detach?.();
    active.widget.dispose();
    if (error) {
      active.reject(error);
    }
    if (!this.#closed) {
      this.#tui.requestRender();
    }
  }
}
