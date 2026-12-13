import { getKeybindings, Text } from '@earendil-works/pi-tui';
import { DynamicBorder, getSelectListTheme } from './pi-components.ts';
import type { TuiContext } from './context.ts';
import { AuthLoginDialog } from './auth-dialog.ts';
import { cleanAuthLine } from './auth-prompt.ts';
import { AuthSelectorPanel } from './auth-selector.ts';
import type { TuiAuthCapability, TuiAuthProvider, TuiPanel } from './types.ts';

const REMOTE_REFUSAL =
  'OAuth login is only available in a local zf tui session. Run zf auth login <provider> --oauth on the host.';
const LOAD_FAILED = 'Could not load OAuth login providers.';
const LOGIN_FAILED = 'OAuth login failed. Try again or run zf auth login <provider> --oauth.';

class AuthLoadingPanel implements TuiPanel {
  public readonly capturesViewportInput = true;
  public readonly signal: AbortSignal;
  readonly #abort = new AbortController();
  readonly #border = new DynamicBorder();
  readonly #onCancel: () => void;

  public constructor(onCancel: () => void) {
    this.#onCancel = onCancel;
    this.signal = this.#abort.signal;
  }

  public render(width: number): readonly string[] {
    const dim = getSelectListTheme().description;
    const border = this.#border.render(width);
    return [
      ...border,
      ...new Text(dim('Loading OAuth providers...'), 1, 0).render(width),
      ...new Text(dim('Escape to cancel'), 1, 0).render(width),
      ...border,
    ];
  }

  public handleInput(data: string): void {
    if (getKeybindings().matches(data, 'tui.select.cancel')) {
      this.dispose();
      this.#onCancel();
    }
  }

  public invalidate(): void {}

  public dispose(): void {
    this.#abort.abort();
  }
}

const closeWithMessage = (context: TuiContext, dialog: TuiPanel, message: string): void => {
  if (!context.closed() && context.screen.dialog === dialog) {
    context.screen.focus();
    context.screen.message(message);
  }
};

const successMessage = (provider: TuiAuthProvider): string => {
  const label = provider.signedInLabel
    ? cleanAuthLine(provider.signedInLabel)
    : `Logged in to ${cleanAuthLine(provider.name)}`;
  return `${label}. Use Ctrl+L or /model to choose a model.`;
};

const handleLoginFailure = (context: TuiContext, dialog: AuthLoginDialog): void => {
  if (context.closed()) {
    return;
  }
  const message = dialog.signal.aborted ? 'Login cancelled' : LOGIN_FAILED;
  if (context.screen.dialog === dialog) {
    context.screen.focus();
    context.screen.message(message);
  } else if (dialog.signal.aborted && context.screen.dialog === undefined) {
    context.screen.message('Login cancelled');
  }
};

const runProviderLogin = async (
  context: TuiContext,
  auth: TuiAuthCapability,
  provider: TuiAuthProvider,
): Promise<void> => {
  const dialog = new AuthLoginDialog(context.screen.tui, provider, () =>
    closeWithMessage(context, dialog, 'Login cancelled'),
  );
  context.screen.focus(dialog);
  try {
    await auth.login(provider.id, {
      signal: dialog.signal,
      notify: (event) => dialog.notify(event),
      prompt: (prompt) => dialog.prompt(prompt),
    });
    if (!dialog.signal.aborted) {
      closeWithMessage(context, dialog, successMessage(provider));
    }
  } catch {
    handleLoginFailure(context, dialog);
  }
};

const openProviderSelector = (
  context: TuiContext,
  auth: TuiAuthCapability,
  providers: readonly TuiAuthProvider[],
  initialQuery: string,
): void => {
  const panel = new AuthSelectorPanel({
    providers,
    initialQuery,
    onSelect: (selected) => {
      if (!context.closed() && context.screen.dialog === panel) {
        void runProviderLogin(context, auth, selected);
      }
    },
    onCancel: () => closeWithMessage(context, panel, 'Login cancelled'),
  });
  context.screen.focus(panel);
};

const matchProvider = (
  providers: readonly TuiAuthProvider[],
  query: string,
): TuiAuthProvider | undefined => {
  const needle = query.trim().toLowerCase();
  return needle.length === 0
    ? undefined
    : providers.find((provider) => provider.id.trim().toLowerCase() === needle);
};

const loadProviders = async (
  context: TuiContext,
  auth: TuiAuthCapability,
): Promise<readonly TuiAuthProvider[] | undefined> => {
  const loading = new AuthLoadingPanel(() => closeWithMessage(context, loading, 'Login cancelled'));
  context.screen.focus(loading);
  try {
    const providers = await auth.listProviders(loading.signal);
    if (context.closed() || context.screen.dialog !== loading || loading.signal.aborted) {
      return undefined;
    }
    if (providers.length === 0) {
      closeWithMessage(context, loading, 'No OAuth login providers available.');
      return undefined;
    }
    return providers;
  } catch {
    closeWithMessage(context, loading, loading.signal.aborted ? 'Login cancelled' : LOAD_FAILED);
    return undefined;
  }
};

export const loginOAuth = async (context: TuiContext, query = ''): Promise<void> => {
  const { auth } = context;
  if (!auth) {
    throw new Error(REMOTE_REFUSAL);
  }
  const providers = await loadProviders(context, auth);
  if (!providers) {
    return;
  }
  const direct = matchProvider(providers, query);
  if (direct) {
    await runProviderLogin(context, auth, direct);
  } else {
    openProviderSelector(context, auth, providers, query);
  }
};
